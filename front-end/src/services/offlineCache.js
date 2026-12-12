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
      .map((row) => [readingIdentity(row), row]),
  );

  for (const reading of filterDeviceRecords(incomingRows, scopedDeviceId)) {
    if (reading.data_source !== 'physical_sensor'
        || !Number.isFinite(Date.parse(reading.created_at))) {
      continue;
    }

    const rawValue = reading.raw_adc ?? reading.turbidity_value;
    const rawAdc = rawValue === null || rawValue === undefined || rawValue === ''
      ? null
      : Number(rawValue);
    if (rawAdc !== null && (!Number.isInteger(rawAdc) || rawAdc < 0 || rawAdc > 4095)) {
      continue;
    }

    const sensorVoltageValue = reading.sensor_voltage;
    const sensorVoltage = sensorVoltageValue === null || sensorVoltageValue === undefined
      || sensorVoltageValue === '' ? null : Number(sensorVoltageValue);
    const clarityValue = reading.clarity_percentage;
    const clarity = clarityValue === null || clarityValue === undefined || clarityValue === ''
      ? null : Number(clarityValue);
    if (rawAdc === null && !Number.isFinite(sensorVoltage)
        && (!Number.isFinite(clarity) || clarity < 0 || clarity > 100)) {
      continue;
    }

    const identity = readingIdentity(reading);
    if (!identity) continue;
    const existing = rows.get(identity);
    if (existing && !existing.synced) continue;

    rows.set(identity, {
      id: String(reading.id || identity),
      device_reading_id: identity,
      device_id: scopedDeviceId,
      turbidity_value: rawAdc,
      raw_adc: rawAdc,
      sensor_voltage: Number.isFinite(sensorVoltage) ? sensorVoltage : null,
      ntu_value: null,
      ntu_calibrated: false,
      clarity_percentage: Number.isFinite(clarity) && clarity >= 0 && clarity <= 100
        ? clarity : null,
      water_status: reading.water_status || 'Uncalibrated',
      created_at: reading.created_at,
      data_source: 'physical_sensor',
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
      .map((row) => [cycleIdentity(row), row]),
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
