import { normalizeClarityPercentage } from './ntuMeasurements.js';

export const FILTRATION_ESTIMATE_CONFIG = Object.freeze({
  sampleWindow: 5,
  maximumWindowSpread: 3,
  noiseDeadband: 3,
  minimumGainPerCycle: 4,
  maximumGainPerCycle: 6,
  maximumSessionGapMs: 15 * 60 * 1000,
});

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function stableWindow(readings, start, size) {
  const window = readings.slice(start, start + size);
  if (window.length !== size) return null;
  const values = window.map((reading) => normalizeClarityPercentage(reading.clarity_percentage));
  if (values.some((value) => value === null)) return null;
  if (Math.max(...values) - Math.min(...values) > FILTRATION_ESTIMATE_CONFIG.maximumWindowSpread) {
    return null;
  }
  return median(values);
}

function latestContinuousSession(readings) {
  const unique = new Map();
  (Array.isArray(readings) ? readings : []).forEach((reading) => {
    const clarity = normalizeClarityPercentage(reading?.clarity_percentage);
    const timestamp = Date.parse(reading?.created_at || '');
    if (clarity === null || !Number.isFinite(timestamp)) return;
    // Polling can return the same firmware sample more than once. Treat identical
    // timestamps as one observation so repeated polls cannot fake a stable window.
    const identity = String(timestamp);
    const existing = unique.get(String(identity));
    if (!existing || timestamp >= existing.timestamp) {
      unique.set(String(identity), { clarity_percentage: clarity, created_at: reading.created_at, timestamp });
    }
  });

  const ordered = [...unique.values()].sort((a, b) => a.timestamp - b.timestamp);
  if (!ordered.length) return [];
  let sessionStart = 0;
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index].timestamp - ordered[index - 1].timestamp
        > FILTRATION_ESTIMATE_CONFIG.maximumSessionGapMs) {
      sessionStart = index;
    }
  }
  return ordered.slice(sessionStart);
}

/**
 * Estimates a possible cycle range from stable, ESP32-reported clarity improvement.
 * This is an explicitly heuristic estimate; clarity readings cannot confirm physical
 * filter passes. It never derives clarity from NTU or ADC.
 */
export function estimatePossibleFiltrationCycles(readings) {
  const session = latestContinuousSession(readings);
  const { sampleWindow } = FILTRATION_ESTIMATE_CONFIG;
  if (session.length < sampleWindow * 2) {
    return {
      minimum: null,
      maximum: null,
      baseline: null,
      latest: null,
      improvement: null,
      message: 'Collecting at least 10 real clarity readings in the current session.',
    };
  }

  const latestStart = session.length - sampleWindow;
  const latest = stableWindow(session, latestStart, sampleWindow);
  if (latest === null) {
    return {
      minimum: null,
      maximum: null,
      baseline: null,
      latest: null,
      improvement: null,
      message: 'Waiting for the latest five readings to become stable.',
    };
  }

  let baseline = null;
  for (let start = 0; start <= latestStart - sampleWindow; start += 1) {
    const candidate = stableWindow(session, start, sampleWindow);
    if (candidate !== null) {
      baseline = candidate;
      break;
    }
  }

  if (baseline === null) {
    return {
      minimum: null,
      maximum: null,
      baseline: null,
      latest,
      improvement: null,
      message: 'Waiting for five stable starting readings before estimating cycles.',
    };
  }

  const improvement = latest - baseline;
  const effectiveImprovement = improvement - FILTRATION_ESTIMATE_CONFIG.noiseDeadband;
  if (effectiveImprovement <= 0) {
    return {
      minimum: 0,
      maximum: 0,
      baseline,
      latest,
      improvement,
      message: 'No meaningful clarity improvement beyond the 3-point noise buffer.',
    };
  }

  const minimum = Math.floor(
    effectiveImprovement / FILTRATION_ESTIMATE_CONFIG.maximumGainPerCycle,
  );
  const maximum = Math.floor(
    effectiveImprovement / FILTRATION_ESTIMATE_CONFIG.minimumGainPerCycle,
  );

  return {
    minimum,
    maximum: Math.max(minimum, maximum),
    baseline,
    latest,
    improvement,
    message: `Stable clarity improved by ${improvement.toFixed(1)} percentage points in this session.`,
  };
}
