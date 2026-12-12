import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  deviceStorageKey,
  filterDeviceRecords,
  matchesDevice,
  requireDeviceId,
} from './deviceScope';
import {
  mergeCachedCycles,
  mergeCachedReadings,
} from './offlineCache';
import { selectRepresentativeSensorReadings } from './sensorReadings';
import {
  normalizeCalibratedNtuValue,
  normalizeNtuValue,
} from './ntuMeasurements';

const READINGS_KEY = 'aquasense.offline.readings.v1';
const CYCLES_KEY = 'aquasense.offline.cycles.v1';
const ALERTS_KEY = 'aquasense.offline.alerts.v1';
const DEVICE_ONLINE_KEY = 'aquasense.device.online.v1';
const MAX_LOCAL_READINGS = 2000;
const MAX_LOCAL_CYCLES = 200;
const MAX_LOCAL_ALERTS = 100;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WATER_STATUSES = new Set(['Good', 'Warning', 'Poor', 'Uncalibrated']);

let writeQueue = Promise.resolve();

function serialize(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

async function readJson(key, fallback) {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Could not read local queue "${key}": ${error.message}`);
  }
  if (!Array.isArray(parsed)) throw new Error(`Local queue "${key}" is not an array.`);
  return parsed;
}

async function writeJson(key, value) {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

function rowIdentity(row) {
  return String(
    row.device_reading_id
    || row.start_operation_id
    || row.event_key
    || row.id,
  );
}

async function readDeviceRows(baseKey, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const scopedKey = deviceStorageKey(baseKey, scopedDeviceId);
  const scopedRows = await readJson(scopedKey, []);
  if (scopedRows.some((row) => !matchesDevice(row, scopedDeviceId))) {
    throw new Error('A device-scoped offline queue contains a record for another device.');
  }

  const legacyRows = await readJson(baseKey, []);
  const matchingLegacy = filterDeviceRecords(legacyRows, scopedDeviceId);
  if (!matchingLegacy.length) return scopedRows;

  const merged = new Map(matchingLegacy.map((row) => [rowIdentity(row), row]));
  scopedRows.forEach((row) => merged.set(rowIdentity(row), row));
  const nextRows = [...merged.values()];
  await writeJson(scopedKey, nextRows);
  await writeJson(baseKey, legacyRows.filter((row) => !matchesDevice(row, scopedDeviceId)));
  return nextRows;
}

async function writeDeviceRows(baseKey, deviceId, rows) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (rows.some((row) => !matchesDevice(row, scopedDeviceId))) {
    throw new Error('An offline record cannot be written to another device’s queue.');
  }
  await writeJson(deviceStorageKey(baseKey, scopedDeviceId), rows);
}

function pruneReadings(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (sorted.length <= MAX_LOCAL_READINGS) return sorted;
  const unsynced = sorted.filter((row) => !row.synced);
  const synced = sorted.filter((row) => row.synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_READINGS - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

function pruneCycles(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  if (sorted.length <= MAX_LOCAL_CYCLES) return sorted;
  const unsynced = sorted.filter((row) => !row.synced);
  const synced = sorted.filter((row) => row.synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_CYCLES - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
}

function pruneAlerts(rows) {
  const sorted = [...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  if (sorted.length <= MAX_LOCAL_ALERTS) return sorted;
  const unsynced = sorted.filter((row) => row.event_type && !row.is_synced);
  const synced = sorted.filter((row) => !row.event_type || row.is_synced);
  const remainingSynced = Math.max(0, MAX_LOCAL_ALERTS - unsynced.length);
  return [...unsynced, ...synced.slice(0, remainingSynced)]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}

export async function getOfflineReadings(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return serialize(async () => {
    const rows = await readDeviceRows(READINGS_KEY, scopedDeviceId);
    const sanitized = rows.flatMap((row) => {
      const ntuValue = normalizeNtuValue(row.ntu_value);
      if (ntuValue === null) return [];
      const safeRow = { ...row, ntu_value: ntuValue };
      delete safeRow.raw_adc;
      delete safeRow.turbidity_value;
      delete safeRow.sensor_voltage;
      delete safeRow.ntu_calibrated;
      delete safeRow.ntu_estimate;
      delete safeRow.ntu_estimated;
      delete safeRow.clarity_percentage;
      return [safeRow];
    });
    if (JSON.stringify(sanitized) !== JSON.stringify(rows)) {
      await writeDeviceRows(READINGS_KEY, scopedDeviceId, sanitized);
    }
    return sanitized.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  });
}

export async function clearOfflineReadings(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, scopedDeviceId);
    await writeDeviceRows(READINGS_KEY, scopedDeviceId, []);
    return current.length;
  });
}

export async function deleteOfflineReading(deviceId, readingId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const targetId = String(readingId || '');
  if (!targetId) throw new Error('Choose a saved reading to delete.');
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, scopedDeviceId);
    const next = current.filter((row) => String(row.device_reading_id || row.id) !== targetId);
    const deleted = current.length - next.length;
    if (deleted) await writeDeviceRows(READINGS_KEY, scopedDeviceId, next);
    return { readings: next, deleted };
  });
}

export async function cacheCloudReadings(deviceId, readings) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, scopedDeviceId);
    const next = mergeCachedReadings(current, readings, scopedDeviceId);
    await writeDeviceRows(READINGS_KEY, scopedDeviceId, next);
    return next;
  });
}

export async function saveOfflineReading(reading) {
  const deviceId = requireDeviceId(reading?.device_id);
  if (!reading || typeof reading.device_reading_id !== 'string' || !UUID_RE.test(reading.device_reading_id)) {
    throw new Error('Offline reading must have a valid device_reading_id UUID.');
  }
  const ntuValue = normalizeNtuValue(reading.ntu_value);
  const waterStatus = reading.water_status || 'Uncalibrated';
  if (ntuValue === null
      || !WATER_STATUSES.has(waterStatus)
      || typeof reading.created_at !== 'string'
      || !Number.isFinite(Date.parse(reading.created_at))) {
    throw new Error('Offline reading must contain a valid NTU measurement and timestamp.');
  }

  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, deviceId);
    const existingIndex = current.findIndex(
      (item) => item.device_reading_id === reading.device_reading_id,
    );
    if (existingIndex >= 0) {
      const existing = current[existingIndex];
      if (normalizeNtuValue(existing.ntu_value) !== null) return current;
      const restored = current.map((item, index) => (
        index === existingIndex
          ? {
              id: item.id || reading.id || `offline:${reading.device_reading_id}`,
              device_reading_id: reading.device_reading_id,
              device_id: deviceId,
              ntu_value: ntuValue,
              water_status: waterStatus,
              created_at: reading.created_at,
              data_source: 'physical_sensor',
              source_mode: reading.source_mode || item.source_mode || 'wifi_ap_offline',
              synced: false,
              synced_at: null,
            }
          : item
      ));
      await writeDeviceRows(READINGS_KEY, deviceId, restored);
      return restored;
    }

    const record = {
      id: reading.id || `offline:${reading.device_reading_id}`,
      device_reading_id: reading.device_reading_id,
      device_id: deviceId,
      ntu_value: ntuValue,
      water_status: waterStatus,
      created_at: reading.created_at,
      data_source: 'physical_sensor',
      source_mode: reading.source_mode || 'wifi_ap_offline',
      synced: false,
      synced_at: null,
    };
    const next = pruneReadings([record, ...current]);
    await writeDeviceRows(READINGS_KEY, deviceId, next);
    return next;
  });
}

export async function getUnsyncedOfflineReadings(deviceId) {
  const rows = await getOfflineReadings(deviceId);
  return rows
    .filter((row) => !row.synced)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

export async function markOfflineReadingsSynced(deviceId, readingIds) {
  const idSet = new Set(readingIds);
  if (!idSet.size) return;
  return serialize(async () => {
    const current = await readDeviceRows(READINGS_KEY, deviceId);
    const nowIso = new Date().toISOString();
    const next = current.map((row) => (
      idSet.has(row.device_reading_id)
        ? { ...row, synced: true, synced_at: nowIso }
        : row
    ));
    await writeDeviceRows(READINGS_KEY, deviceId, pruneReadings(next));
  });
}

export async function queryOfflineReadingsPage({ deviceId, from, to, page = 0, pageSize = 20 } = {}) {
  const rows = await getOfflineReadings(deviceId);
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const filtered = rows.filter((row) => {
    const time = Date.parse(row.created_at);
    return Number.isFinite(time) && time >= fromMs && time <= toMs;
  });
  const start = page * pageSize;
  return {
    readings: filtered.slice(start, start + pageSize),
    totalCount: filtered.length,
  };
}

export async function queryOfflineReadingAverages({ deviceId, from, to, interval = 'day' } = {}) {
  const rows = await getOfflineReadings(deviceId);
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const buckets = new Map();

  for (const reading of rows) {
    const timestamp = Date.parse(reading.created_at);
    const value = normalizeCalibratedNtuValue(reading);
    if (!Number.isFinite(timestamp) || timestamp < fromMs || timestamp > toMs) continue;
    if (value === null) continue;

    const manilaDate = new Date(timestamp + MANILA_OFFSET_MS);
    if (interval === 'hour') manilaDate.setUTCMinutes(0, 0, 0);
    else manilaDate.setUTCHours(0, 0, 0, 0);

    const bucketTime = manilaDate.getTime() - MANILA_OFFSET_MS;
    const bucket = buckets.get(bucketTime) || { sum: 0, count: 0, sampleTimestamp: null, waterStatus: null };
    bucket.sum += value;
    bucket.count += 1;
    if (!bucket.sampleTimestamp || timestamp > Date.parse(bucket.sampleTimestamp)) {
      bucket.sampleTimestamp = reading.created_at;
      bucket.waterStatus = reading.water_status;
    }
    buckets.set(bucketTime, bucket);
  }

  return [...buckets.entries()]
    .sort(([a], [b]) => a - b)
    .map(([time, bucket]) => ({
      timestamp: new Date(time).toISOString(),
      value: bucket.sum / bucket.count,
      count: bucket.count,
      sampleTimestamp: bucket.sampleTimestamp,
      water_status: bucket.waterStatus,
      aggregation: interval,
    }));
}

export async function queryOfflineRepresentativeReadings({ deviceId, from, to, maxPoints = 30 } = {}) {
  const rows = await getOfflineReadings(deviceId);
  const fromMs = from ? Date.parse(from) : -Infinity;
  const toMs = to ? Date.parse(to) : Infinity;
  const filtered = rows
    .filter((reading) => {
      const time = Date.parse(reading.created_at);
      return Number.isFinite(time) && time >= fromMs && time <= toMs;
    })
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  return selectRepresentativeSensorReadings(filtered, maxPoints, 'ntu_value', 3000);
}

// ---- Offline Filtration Cycles ----

export async function getOfflineCycles(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return serialize(async () => {
    const rows = await readDeviceRows(CYCLES_KEY, scopedDeviceId);
    const sanitized = rows.map((cycle) => {
      if (cycle.measurement_unit === 'ntu') return cycle;
      return {
        ...cycle,
        initial_turbidity: null,
        final_turbidity: null,
        measurement_unit: 'legacy_unknown',
      };
    });
    if (JSON.stringify(sanitized) !== JSON.stringify(rows)) {
      await writeDeviceRows(CYCLES_KEY, scopedDeviceId, sanitized);
    }
    return sanitized.sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at));
  });
}

export async function cacheCloudCycles(deviceId, cycles) {
  const scopedDeviceId = requireDeviceId(deviceId);
  return serialize(async () => {
    const current = await readDeviceRows(CYCLES_KEY, scopedDeviceId);
    const next = mergeCachedCycles(current, cycles, scopedDeviceId);
    await writeDeviceRows(CYCLES_KEY, scopedDeviceId, next);
    return next;
  });
}

export async function upsertOfflineCycle(cycle) {
  const deviceId = requireDeviceId(cycle?.device_id);
  if (!cycle || typeof cycle.id !== 'string'
      || typeof cycle.start_operation_id !== 'string' || !UUID_RE.test(cycle.start_operation_id)
      || !['in_progress', 'completed', 'cancelled'].includes(cycle.status)
      || cycle.measurement_unit !== 'ntu') {
    throw new Error('Offline cycle is missing a valid ID, start operation, or status.');
  }
  return serialize(async () => {
    const current = await readDeviceRows(CYCLES_KEY, deviceId);
    const index = current.findIndex((item) => item.id === cycle.id || (cycle.start_operation_id && item.start_operation_id === cycle.start_operation_id));
    let next;
    if (index >= 0) {
      next = [...current];
      next[index] = { ...current[index], ...cycle };
    } else {
      next = [cycle, ...current];
    }
    next = pruneCycles(next);
    await writeDeviceRows(CYCLES_KEY, deviceId, next);
    return next;
  });
}

export async function getUnsyncedOfflineCycles(deviceId) {
  const rows = await getOfflineCycles(deviceId);
  return rows
    .filter((row) => !row.synced)
    .sort((a, b) => Date.parse(a.started_at) - Date.parse(b.started_at));
}

function cycleSyncState(cycle) {
  return JSON.stringify([
    cycle.start_operation_id,
    cycle.completion_operation_id,
    cycle.cancellation_operation_id,
    cycle.status,
    cycle.started_at,
    cycle.completed_at,
    cycle.cancelled_at,
    cycle.initial_turbidity,
    cycle.final_turbidity,
    cycle.measurement_unit,
  ]);
}

export async function markOfflineCyclesSynced(deviceId, acknowledgedCycles) {
  if (!acknowledgedCycles.length) return;
  const acknowledged = new Map(acknowledgedCycles.map((cycle) => [cycle.id, cycle]));
  return serialize(async () => {
    const current = await readDeviceRows(CYCLES_KEY, deviceId);
    const next = current.map((row) => {
      const submitted = acknowledged.get(row.id);
      return submitted && cycleSyncState(row) === cycleSyncState(submitted)
        ? { ...row, synced: true }
        : row;
    });
    await writeDeviceRows(CYCLES_KEY, deviceId, next);
  });
}

// ---- Offline Local Alerts ----

export async function getOfflineAlerts(deviceId) {
  return serialize(async () => {
    const rows = await readDeviceRows(ALERTS_KEY, deviceId);
    return rows.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  });
}

export async function saveOfflineAlert(alert) {
  const deviceId = requireDeviceId(alert?.device_id);
  if (!alert || typeof alert.id !== 'string' || !alert.id) {
    throw new Error('Offline alert must have a local ID.');
  }
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, deviceId);
    const index = current.findIndex((item) => (
      item.id === alert.id || (alert.event_key && item.event_key === alert.event_key)
    ));
    let next;
    if (index >= 0) {
      next = [...current];
      next[index] = {
        ...alert,
        ...current[index],
        is_read: current[index].is_read || alert.is_read,
        is_synced: current[index].is_synced || alert.is_synced,
      };
    } else {
      next = [alert, ...current];
    }
    next = pruneAlerts(next);
    await writeDeviceRows(ALERTS_KEY, deviceId, next);
    return next;
  });
}

export async function markOfflineAlertRead(deviceId, alertId) {
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, deviceId);
    const next = current.map((item) => item.id === alertId ? { ...item, is_read: true } : item);
    await writeDeviceRows(ALERTS_KEY, deviceId, next);
    return next;
  });
}

export async function markAllOfflineAlertsRead(deviceId) {
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, deviceId);
    const next = current.map((item) => ({ ...item, is_read: true }));
    await writeDeviceRows(ALERTS_KEY, deviceId, next);
    return next;
  });
}

export async function clearOfflineAlert(deviceId, alertId) {
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, deviceId);
    const next = current.filter((item) => item.id !== alertId);
    await writeDeviceRows(ALERTS_KEY, deviceId, next);
    return next;
  });
}

export async function getUnsyncedOfflineAlerts(deviceId) {
  const rows = await getOfflineAlerts(deviceId);
  return rows.filter((row) => row.event_type && !row.is_synced);
}

export async function markOfflineAlertsSynced(deviceId, alertIds) {
  const idSet = new Set(alertIds);
  if (!idSet.size) return;
  return serialize(async () => {
    const current = await readDeviceRows(ALERTS_KEY, deviceId);
    const next = current.map((row) => (
      idSet.has(row.id) ? { ...row, is_synced: true } : row
    ));
    await writeDeviceRows(ALERTS_KEY, deviceId, next);
  });
}

export async function getLastKnownDeviceOnline(deviceId) {
  const value = await AsyncStorage.getItem(deviceStorageKey(DEVICE_ONLINE_KEY, deviceId));
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

export async function saveLastKnownDeviceOnline(deviceId, isOnline) {
  return serialize(() => AsyncStorage.setItem(
    deviceStorageKey(DEVICE_ONLINE_KEY, deviceId),
    String(Boolean(isOnline)),
  ));
}
