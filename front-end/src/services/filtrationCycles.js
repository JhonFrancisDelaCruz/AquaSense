import { supabase } from './supabase';
import { newOperationId, sendFiltrationCycleAction } from './provisioning';
import { isAquaSenseWifiConnected, sendAquaSenseCycleAction } from './esp32Wifi';
import {
  cacheCloudCycles,
  getOfflineCycles,
  upsertOfflineCycle,
} from './offlineStorage';
import { recordAlertEvent } from './alertEvents';
import { filterDeviceRecords, requireDeviceId } from './deviceScope';

function mergeCycles(cloudCycles, localCycles, deviceId) {
  const scopedCloud = filterDeviceRecords(cloudCycles, deviceId);
  const scopedLocal = filterDeviceRecords(localCycles, deviceId);
  const byStartOp = new Map();
  for (const cycle of scopedCloud) {
    const key = cycle.start_operation_id || cycle.id;
    byStartOp.set(key, { ...cycle, source_mode: 'cloud', synced: true });
  }
  for (const local of scopedLocal) {
    const key = local.start_operation_id || local.id;
    const existing = byStartOp.get(key);
    if (!existing) {
      byStartOp.set(key, local);
    } else if (existing.status === 'in_progress' && local.status !== 'in_progress') {
      byStartOp.set(key, { ...existing, ...local, id: existing.id, cycle_number: existing.cycle_number });
    }
  }
  return [...byStartOp.values()].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

export async function getFiltrationCycles({ deviceId, preferOffline = false } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const localCycles = await getOfflineCycles(scopedDeviceId);
  if (preferOffline || !supabase) return localCycles;
  try {
    const { data, error } = await supabase.from('filtration_cycles')
      .select('id, device_id, cycle_number, start_operation_id, completion_operation_id, cancellation_operation_id, started_at, completed_at, cancelled_at, initial_turbidity, final_turbidity, measurement_unit, status, created_at')
      .eq('device_id', scopedDeviceId)
      .order('started_at', { ascending: false })
      .limit(1000);
    if (error) throw error;
    const cloudCycles = (data || []).map((cycle) => {
      const isNtuCycle = cycle.measurement_unit === 'ntu';
      return {
        ...cycle,
        initial_turbidity: isNtuCycle ? cycle.initial_turbidity : null,
        final_turbidity: isNtuCycle ? cycle.final_turbidity : null,
        measurement_unit: isNtuCycle ? 'ntu' : 'legacy_unknown',
      };
    });
    await cacheCloudCycles(scopedDeviceId, cloudCycles);
    const refreshedLocalCycles = await getOfflineCycles(scopedDeviceId);
    return mergeCycles(cloudCycles, refreshedLocalCycles, scopedDeviceId);
  } catch (error) {
    if (localCycles.length && Number(error?.status) !== 401 && Number(error?.status) !== 403) {
      return localCycles;
    }
    throw error;
  }
}

export async function startFiltrationCycle({
  deviceId,
  isOwner = false,
  offlineMode = false,
  latestTurbidity = null,
  keepConnected = false,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!isOwner) throw new Error('Verified Owner access is required to start a filtration cycle.');
  let operationId;
  if (offlineMode || await isAquaSenseWifiConnected()) {
    operationId = newOperationId();
    await sendAquaSenseCycleAction('start', operationId, { deviceId: scopedDeviceId });
  } else {
    ({ operationId } = await sendFiltrationCycleAction('start', '', {
      deviceId: scopedDeviceId,
      isOwner,
      keepConnected,
    }));
  }
  try {
    await recordAlertEvent(scopedDeviceId, 'filtration_cycle_started', `filtration-start:${operationId}`);
  } catch (alertError) {
    console.warn('[Alerts] Could not save filtration-cycle alert:', alertError);
  }
  if (!offlineMode && supabase) {
    try {
      return await getFiltrationCycles({ deviceId: scopedDeviceId });
    } catch (error) {
      if (Number(error?.status) === 401 || Number(error?.status) === 403) throw error;
    }
  }
  const existing = await getOfflineCycles(scopedDeviceId);
  const nextNum = existing.reduce((max, item) => Math.max(max, Number(item.cycle_number) || 0), 0) + 1;
  await upsertOfflineCycle({
    id: `offline-cycle-${operationId}`,
    device_id: scopedDeviceId,
    cycle_number: nextNum,
    start_operation_id: operationId,
    completion_operation_id: null,
    cancellation_operation_id: null,
    started_at: new Date().toISOString(),
    completed_at: null,
    cancelled_at: null,
    initial_turbidity: latestTurbidity ?? null,
    final_turbidity: null,
    measurement_unit: 'ntu',
    status: 'in_progress',
    source_mode: 'wifi_ap_offline',
    synced: false,
  });
  return getFiltrationCycles({ deviceId: scopedDeviceId, preferOffline: offlineMode });
}

export async function completeFiltrationCycle(cycleId, {
  deviceId,
  isOwner = false,
  offlineMode = false,
  latestTurbidity = null,
  keepConnected = false,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!isOwner) throw new Error('Verified Owner access is required to complete a filtration cycle.');
  const isLocal = String(cycleId || '').startsWith('offline-cycle-');
  const commandCycleId = isLocal ? 'offline' : cycleId;
  let operationId;
  if (offlineMode || await isAquaSenseWifiConnected()) {
    operationId = newOperationId();
    await sendAquaSenseCycleAction('complete', operationId, { deviceId: scopedDeviceId });
  } else {
    ({ operationId } = await sendFiltrationCycleAction('complete', commandCycleId, {
      deviceId: scopedDeviceId,
      isOwner,
      keepConnected,
    }));
  }
  try {
    await recordAlertEvent(
      scopedDeviceId,
      'filtration_cycle_completed',
      `filtration-complete:${cycleId}:${operationId}`,
    );
  } catch (alertError) {
    console.warn('[Alerts] Could not save filtration-cycle alert:', alertError);
  }

  const localCycles = await getOfflineCycles(scopedDeviceId);
  const matched = localCycles.find((item) => item.id === cycleId);
  if (matched && (offlineMode || isLocal)) {
    await upsertOfflineCycle({
      ...matched,
      status: 'completed',
      completed_at: new Date().toISOString(),
      final_turbidity: latestTurbidity ?? matched.final_turbidity ?? null,
      completion_operation_id: operationId,
      synced: false,
    });
  }

  if (!offlineMode && !isLocal && supabase) {
    try {
      return await getFiltrationCycles({ deviceId: scopedDeviceId });
    } catch (error) {
      if (Number(error?.status) === 401 || Number(error?.status) === 403) throw error;
    }
  }
  return getFiltrationCycles({ deviceId: scopedDeviceId, preferOffline: offlineMode });
}

export async function cancelFiltrationCycle(cycleId, {
  deviceId,
  isOwner = false,
  offlineMode = false,
  keepConnected = false,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!isOwner) throw new Error('Verified Owner access is required to cancel a filtration cycle.');
  const isLocal = String(cycleId || '').startsWith('offline-cycle-');
  const commandCycleId = isLocal ? 'offline' : cycleId;
  let operationId;
  if (offlineMode || await isAquaSenseWifiConnected()) {
    operationId = newOperationId();
    await sendAquaSenseCycleAction('cancel', operationId, { deviceId: scopedDeviceId });
  } else {
    ({ operationId } = await sendFiltrationCycleAction('cancel', commandCycleId, {
      deviceId: scopedDeviceId,
      isOwner,
      keepConnected,
    }));
  }

  const localCycles = await getOfflineCycles(scopedDeviceId);
  const matched = localCycles.find((item) => item.id === cycleId);
  if (matched && (offlineMode || isLocal)) {
    await upsertOfflineCycle({
      ...matched,
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancellation_operation_id: operationId,
      synced: false,
    });
  }

  if (!offlineMode && !isLocal && supabase) {
    try {
      return await getFiltrationCycles({ deviceId: scopedDeviceId });
    } catch (error) {
      if (Number(error?.status) === 401 || Number(error?.status) === 403) throw error;
    }
  }
  return getFiltrationCycles({ deviceId: scopedDeviceId, preferOffline: offlineMode });
}

export function cycleChange(cycle) {
  if (cycle.measurement_unit !== 'ntu'
      || cycle.initial_turbidity == null || cycle.final_turbidity == null) return null;
  const initial = Number(cycle.initial_turbidity);
  const final = Number(cycle.final_turbidity);
  if (!Number.isFinite(initial) || !Number.isFinite(final)
      || initial < 0 || final < 0 || initial > 3000 || final > 3000) return null;
  // Positive values mean turbidity decreased during the cycle.
  return initial - final;
}

export function cycleDurationMs(cycle) {
  const start = Date.parse(cycle.started_at);
  const end = Date.parse(cycle.completed_at);
  return Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : null;
}

export function formatDuration(milliseconds) {
  if (milliseconds == null) return '--';
  const minutes = Math.floor(milliseconds / 60000);
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return hours ? `${hours}h ${remainder}m` : `${minutes}m`;
}
