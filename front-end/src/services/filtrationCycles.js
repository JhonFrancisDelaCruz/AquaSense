import { newOperationId, sendAquaSenseCycleAction } from './esp32Wifi';
import {
  getOfflineCycles,
  upsertOfflineCycle,
} from './offlineStorage';
import { recordAlertEvent } from './alertEvents';
import { requireDeviceId } from './deviceScope';

export async function getFiltrationCycles({ deviceId } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return getOfflineCycles(scopedDeviceId);
}

export async function startFiltrationCycle({
  deviceId,
  latestTurbidity = null,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const operationId = newOperationId();
  await sendAquaSenseCycleAction('start', operationId, { deviceId: scopedDeviceId });

  try {
    await recordAlertEvent(scopedDeviceId, 'filtration_cycle_started', `filtration-start:${operationId}`);
  } catch (alertError) {
    console.warn('[Alerts] Could not save filtration-cycle alert:', alertError);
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
  return getFiltrationCycles({ deviceId: scopedDeviceId });
}

export async function completeFiltrationCycle(cycleId, {
  deviceId,
  latestTurbidity = null,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const operationId = newOperationId();
  await sendAquaSenseCycleAction('complete', operationId, { deviceId: scopedDeviceId });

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
  if (matched) {
    await upsertOfflineCycle({
      ...matched,
      status: 'completed',
      completed_at: new Date().toISOString(),
      final_turbidity: latestTurbidity ?? matched.final_turbidity ?? null,
      completion_operation_id: operationId,
      synced: false,
    });
  }

  return getFiltrationCycles({ deviceId: scopedDeviceId });
}

export async function cancelFiltrationCycle(cycleId, {
  deviceId,
} = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const operationId = newOperationId();
  await sendAquaSenseCycleAction('cancel', operationId, { deviceId: scopedDeviceId });

  const localCycles = await getOfflineCycles(scopedDeviceId);
  const matched = localCycles.find((item) => item.id === cycleId);
  if (matched) {
    await upsertOfflineCycle({
      ...matched,
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      cancellation_operation_id: operationId,
      synced: false,
    });
  }

  return getFiltrationCycles({ deviceId: scopedDeviceId });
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
