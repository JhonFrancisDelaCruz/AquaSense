import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from './ntuMeasurements.js';

// Compare two saved sensor readings without deriving clarity from NTU.
export function compareFiltrationReadings(beforeReading, afterReading) {
  if (!beforeReading || !afterReading) return null;

  const beforeNtu = normalizeCalibratedNtuValue(beforeReading);
  const afterNtu = normalizeCalibratedNtuValue(afterReading);
  const beforeClarity = normalizeClarityPercentage(beforeReading.clarity_percentage);
  const afterClarity = normalizeClarityPercentage(afterReading.clarity_percentage);

  return {
    beforeNtu,
    afterNtu,
    beforeClarity,
    afterClarity,
    ntuReduction: beforeNtu !== null && afterNtu !== null && beforeNtu > 0
      ? ((beforeNtu - afterNtu) / beforeNtu) * 100
      : null,
    clarityChange: beforeClarity !== null && afterClarity !== null
      ? afterClarity - beforeClarity
      : null,
  };
}

export function formatSignedValue(value, suffix = '') {
  if (!Number.isFinite(value)) return 'Unavailable';
  const rounded = Math.abs(value) < 0.05 ? 0 : value;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}${suffix}`;
}
