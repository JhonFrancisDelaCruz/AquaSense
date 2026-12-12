export const MAX_SENSOR_NTU = 3000;

function parseFiniteValue(value) {
  if (
    value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '')
  ) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function normalizeNtuValue(value) {
  const ntu = parseFiniteValue(value);
  return ntu !== null && ntu >= 0 && ntu <= MAX_SENSOR_NTU ? ntu : null;
}

export function clarityPercentageFromNtu(value) {
  const ntu = normalizeNtuValue(value);
  return ntu === null ? null : Math.max(0, Math.min(100, 100 * (1 - ntu / MAX_SENSOR_NTU)));
}

export function normalizeClarityPercentage(value) {
  const percentage = parseFiniteValue(value);
  return percentage !== null && percentage >= 0 && percentage <= 100
    ? percentage
    : null;
}

// Read only the NTU value produced by the ESP32 firmware.
export function normalizeCalibratedNtuValue(reading) {
  return normalizeNtuValue(reading?.ntu_value);
}

export function formatNtuValue(value) {
  const ntu = normalizeNtuValue(value);
  return ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`;
}

export function getTurbidityProgressWidth(containerWidth, ntuValue) {
  const width = Number(containerWidth);
  const ntu = normalizeNtuValue(ntuValue);
  if (!Number.isFinite(width) || width <= 0 || ntu === null) return 0;
  return width * ntu / MAX_SENSOR_NTU;
}
