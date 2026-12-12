import { filterDeviceRecords, requireDeviceId } from './deviceScope.js';

const MAX_CACHED_READINGS = 2000;
const MAX_CACHED_CYCLES = 200;
const VALID_CYCLE_STATES = new Set(['in_progress', 'completed', 'cancelled']);

function readingIdentity(row) {
  return String(row.device_reading_id || row.id || '');
}

function cycleIdentity(row) {
  return String(row.start_operation_id || row.id || '');
}

export function mergeCachedReadings(existingRows, incomingRows, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const rows = new Map(
    filterDeviceRecords(existingRows, scopedDeviceId)
      .flatMap((row) => {
        const ntuValue = Number(row?.ntu_value);
        if (!Number.isFinite(ntuValue) || ntuValue < 0 || ntuValue > 3000) return [];
        const safeRow = { ...row, ntu_value: ntuValue };
        delete safeRow.raw_adc;
        delete safeRow.turbidity_value;
        delete safeRow.sensor_voltage;
        delete safeRow.ntu_calibrated;
        delete safeRow.ntu_estimate;
        delete safeRow.ntu_estimated;
        delete safeRow.clarity_percentage;
        return [[readingIdentity(row), safeRow]];
      }),
  );

  for (const reading of filterDeviceRecords(incomingRows, scopedDeviceId)) {
    const ntuValue = Number(reading?.ntu_value);
    if (reading.data_source !== 'physical_sensor'
        || !Number.isFinite(Date.parse(reading.created_at))
        || !Number.isFinite(ntuValue) || ntuValue < 0 || ntuValue > 3000) continue;

    const identity = readingIdentity(reading);
    if (!identity) continue;
    const existing = rows.get(identity);
    if (existing && !existing.synced) continue;

    rows.set(identity, {
      id: String(reading.id || identity),
      device_reading_id: identity,
      device_id: scopedDeviceId,
      ntu_value: ntuValue,
      water_status: reading.water_status || 'Uncalibrated',
      created_at: reading.created_at,
      data_source: 'physical_sensor',
      measurement_unit: 'ntu',
      source_mode: 'cloud_cache',
      synced: true,
      synced_at: reading.created_at,
    });
  }

  return [...rows.values()]
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, MAX_CACHED_READINGS);
}

export function mergeCachedCycles(existingRows, incomingRows, deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const rows = new Map(
    filterDeviceRecords(existingRows, scopedDeviceId)
      .map((row) => [cycleIdentity(row), row.measurement_unit === 'ntu'
        ? row
        : { ...row, initial_turbidity: null, final_turbidity: null, measurement_unit: 'legacy_unknown' }]),
  );

  for (const cycle of filterDeviceRecords(incomingRows, scopedDeviceId)) {
    if (!cycleIdentity(cycle)
        || !VALID_CYCLE_STATES.has(cycle.status)
        || !Number.isFinite(Date.parse(cycle.started_at))) {
      continue;
    }

    const identity = cycleIdentity(cycle);
    const existing = rows.get(identity);
    if (existing && !existing.synced) continue;
    rows.set(identity, {
      ...cycle,
      id: String(cycle.id || identity),
      device_id: scopedDeviceId,
      source_mode: 'cloud_cache',
      synced: true,
      synced_at: cycle.completed_at || cycle.started_at,
    });
  }

  return [...rows.values()]
    .sort((a, b) => Date.parse(b.started_at) - Date.parse(a.started_at))
    .slice(0, MAX_CACHED_CYCLES);
}
