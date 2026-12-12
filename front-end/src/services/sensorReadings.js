import { normalizeCalibratedNtuValue, normalizeNtuValue } from './ntuMeasurements.js';

const MAX_NTU_VALUE = 3000;
const MAX_FUTURE_READING_MS = 5 * 60 * 1000;
const STALE_READING_MS = 2 * 60 * 1000;
const MAX_MERGED_READINGS = 200;

export function isValidSensorReading(reading, nowMs = Date.now()) {
  if (!reading || (reading.data_source && reading.data_source !== 'physical_sensor')) return false;
  const hasNtu = normalizeNtuValue(reading.ntu_value) !== null;
  const clarity = reading.clarity_percentage;
  const hasClarity = clarity !== null && clarity !== undefined && clarity !== ''
    && Number.isFinite(Number(clarity)) && Number(clarity) >= 0 && Number(clarity) <= 100;
  const adc = reading.turbidity_value ?? reading.raw_adc ?? reading.adc;
  const hasAdc = adc !== null && adc !== undefined && adc !== ''
    && Number.isInteger(Number(adc)) && Number(adc) >= 0 && Number(adc) <= 4095;
  if (!hasNtu && !hasClarity && !hasAdc) return false;
  const timestamp = Date.parse(reading.created_at);
  return Number.isFinite(timestamp)
    && timestamp <= nowMs + MAX_FUTURE_READING_MS;
}

export function selectLatestSensorReading(readings, nowMs = Date.now()) {
  return (Array.isArray(readings) ? readings : [readings])
    .filter((reading) => isValidSensorReading(reading, nowMs))
    .sort((left, right) => Date.parse(right.created_at) - Date.parse(left.created_at))[0] || null;
}

export function mergeSensorReadings(...groups) {
  const byId = new Map();
  groups.flat().forEach((reading) => {
    if (!reading) return;
    const identity = reading.device_reading_id || reading.reading_id || reading.id;
    if (identity === null || identity === undefined) return;
    const key = String(identity);
    const existing = byId.get(key);
    const incomingTime = Date.parse(reading.created_at);
    const existingTime = Date.parse(existing?.created_at);
    if (
      !existing
      || (!Number.isFinite(existingTime) && Number.isFinite(incomingTime))
      || incomingTime >= existingTime
    ) {
      byId.set(key, reading);
    }
  });
  return [...byId.values()]
    .sort((left, right) => (
      Date.parse(right.created_at) - Date.parse(left.created_at)
      || String(right.id || '').localeCompare(String(left.id || ''))
    ))
    .slice(0, MAX_MERGED_READINGS);
}

export function selectRepresentativeSensorReadings(
  readings,
  maxPoints = 60,
  measurementField = 'ntu_value',
  maximumValue = MAX_NTU_VALUE,
) {
  if (!Number.isInteger(maxPoints) || maxPoints < 3) {
    throw new Error('Graph point limit must be at least three.');
  }

  const unique = new Map();
  (Array.isArray(readings) ? readings : []).forEach((reading) => {
    if (!isValidSensorReading(reading)) return;
    const measurement = Number(reading[measurementField]);
    if (!Number.isFinite(measurement) || measurement < 0 || measurement > maximumValue) return;
    const identity = reading.device_reading_id || reading.reading_id || reading.id;
    const key = identity === null || identity === undefined
      ? `${reading.created_at}:${measurement}`
      : String(identity);
    const existing = unique.get(key);
    if (!existing || Date.parse(reading.created_at) >= Date.parse(existing.created_at)) {
      unique.set(key, reading);
    }
  });

  const ordered = [...unique.values()].sort((left, right) => (
    Date.parse(left.created_at) - Date.parse(right.created_at)
    || String(left.id || '').localeCompare(String(right.id || ''))
  ));
  if (ordered.length <= maxPoints) return ordered;

  const first = ordered[0];
  const last = ordered[ordered.length - 1];
  const startTime = Date.parse(first.created_at);
  const endTime = Date.parse(last.created_at);
  const bucketCount = Math.floor((maxPoints - 2) / 2);
  const buckets = Array.from({ length: bucketCount }, () => ({ minimum: null, maximum: null }));
  const selected = new Map([
    [String(first.device_reading_id || first.reading_id || first.id), first],
    [String(last.device_reading_id || last.reading_id || last.id), last],
  ]);

  ordered.forEach((reading, index) => {
    if (index === 0 || index === ordered.length - 1) return;
    const time = Date.parse(reading.created_at);
    const value = Number(reading[measurementField]);
    const bucketIndex = endTime > startTime
      ? Math.min(bucketCount - 1, Math.floor(((time - startTime) / (endTime - startTime)) * bucketCount))
      : Math.min(bucketCount - 1, Math.floor((index / ordered.length) * bucketCount));
    const bucket = buckets[bucketIndex];

    if (!bucket.minimum
      || value < Number(bucket.minimum[measurementField])
      || (value === Number(bucket.minimum[measurementField])
        && time < Date.parse(bucket.minimum.created_at))) {
      bucket.minimum = reading;
    }
    if (!bucket.maximum
      || value > Number(bucket.maximum[measurementField])
      || (value === Number(bucket.maximum[measurementField])
        && time > Date.parse(bucket.maximum.created_at))) {
      bucket.maximum = reading;
    }
  });

  buckets.forEach(({ minimum, maximum }) => {
    [minimum, maximum].forEach((reading) => {
      if (!reading) return;
      const identity = reading.device_reading_id || reading.reading_id || reading.id;
      selected.set(String(identity), reading);
    });
  });

  return [...selected.values()]
    .sort((left, right) => (
      Date.parse(left.created_at) - Date.parse(right.created_at)
      || String(left.id || '').localeCompare(String(right.id || ''))
    ))
    .slice(0, maxPoints);
}

export function selectRepresentativeNtuReadings(readings, maxPoints = 60) {
  const ntuReadings = (Array.isArray(readings) ? readings : [])
    .map((reading) => {
      const ntu = normalizeCalibratedNtuValue(reading);
      return ntu === null ? null : { ...reading, ntu_value: ntu };
    })
    .filter(Boolean);
  return selectRepresentativeSensorReadings(ntuReadings, maxPoints, 'ntu_value', 3000);
}

export function isSensorReadingStale(reading, nowMs = Date.now()) {
  return !isValidSensorReading(reading, nowMs)
    || nowMs - Date.parse(reading.created_at) >= STALE_READING_MS;
}
