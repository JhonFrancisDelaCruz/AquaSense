import { normalizeDeviceId } from './deviceScope.js';
import { normalizeAdcValue, validateSensorCalibration } from './sensorCalibrationMath.js';
import { getValidCompletedCycles } from './filtrationCycleRecords.js';

function unavailable(reason) {
  return {
    status: 'unavailable',
    reason,
    recommendedTotalCycles: null,
    estimatedRemainingCycles: null,
  };
}

/**
 * @param {{
 *   deviceId?: string|null,
 *   measurements?: Array<{device_id?: string, source?: string, calibration_profile_id?: string, completed_cycles?: number, ntu?: number, measured_at?: string}>,
 *   calibrationProfile?: {validated?: boolean, id?: string}|null,
 *   target?: {approved?: boolean, source?: string, ntu?: number}|null
 * }} options
 */
export function estimateCycleRecommendation({
  deviceId,
  measurements = [],
  calibrationProfile = null,
  target = null,
} = {}) {
  const scopedDeviceId = normalizeDeviceId(deviceId);
  if (!scopedDeviceId) return unavailable('Select an authorized device to evaluate a recommendation.');
  if (!calibrationProfile
      || calibrationProfile.validated !== true
      || typeof calibrationProfile.id !== 'string'
      || !calibrationProfile.id.trim()) {
    return unavailable('A validated NTU calibration profile is not available.');
  }
  if (!target
      || target.approved !== true
      || typeof target.source !== 'string'
      || !target.source.trim()
      || !Number.isFinite(target.ntu)
      || target.ntu < 0) {
    return unavailable('No documented or experimentally approved turbidity target is configured.');
  }
  if (!Array.isArray(measurements)) {
    return unavailable('Calibrated physical sensor measurements are unavailable.');
  }
  if (measurements.some((measurement) => (
    measurement?.device_id && normalizeDeviceId(measurement.device_id) !== scopedDeviceId
  ))) {
    return unavailable('Measurements from another device cannot be used for this recommendation.');
  }

  const byCycle = new Map();
  measurements.forEach((measurement) => {
    if (normalizeDeviceId(measurement?.device_id) !== scopedDeviceId
        || measurement?.source !== 'physical_sensor'
        || measurement?.calibration_profile_id !== calibrationProfile.id
        || !Number.isSafeInteger(measurement?.completed_cycles)
        || measurement.completed_cycles < 0
        || !Number.isFinite(measurement?.ntu)
        || measurement.ntu < 0
        || !Number.isFinite(Date.parse(measurement?.measured_at || ''))) return;
    const previous = byCycle.get(measurement.completed_cycles);
    if (!previous || Date.parse(measurement.measured_at) > Date.parse(previous.measured_at)) {
      byCycle.set(measurement.completed_cycles, measurement);
    }
  });
  const points = [...byCycle.values()].sort((left, right) => (
    left.completed_cycles - right.completed_cycles
  ));
  if (points.length < 3) {
    return unavailable('More calibrated measurements across completed cycles are needed.');
  }

  const latest = points[points.length - 1];
  const previous = points[points.length - 2];
  if (latest.ntu >= previous.ntu) {
    return unavailable(latest.ntu > previous.ntu
      ? 'Turbidity increased after the latest completed cycle; a remaining-cycle estimate is not supported.'
      : 'Turbidity did not improve after the latest completed cycle; more measurements are needed.');
  }
  if (latest.ntu <= target.ntu) {
    return {
      status: 'target_reached',
      reason: 'The approved turbidity target has been reached; this does not establish water safety.',
      recommendedTotalCycles: latest.completed_cycles,
      estimatedRemainingCycles: 0,
    };
  }

  const meanCycles = points.reduce((sum, point) => sum + point.completed_cycles, 0) / points.length;
  const meanNtu = points.reduce((sum, point) => sum + point.ntu, 0) / points.length;
  let cycleVariance = 0;
  let cycleNtuCovariance = 0;
  points.forEach((point) => {
    const cycleDelta = point.completed_cycles - meanCycles;
    cycleVariance += cycleDelta * cycleDelta;
    cycleNtuCovariance += cycleDelta * (point.ntu - meanNtu);
  });
  if (cycleVariance === 0) {
    return unavailable('Distinct cycle measurements are needed to estimate a trend.');
  }

  const slope = cycleNtuCovariance / cycleVariance;
  if (slope >= 0) {
    return unavailable(latest.ntu > points[0].ntu
      ? 'Measured turbidity has increased; a remaining-cycle estimate is not supported.'
      : 'Measurements show no decreasing turbidity trend; a remaining-cycle estimate is not supported.');
  }

  const intercept = meanNtu - slope * meanCycles;
  const crossingCycle = Math.ceil((target.ntu - intercept) / slope);
  if (!Number.isSafeInteger(crossingCycle)) {
    return unavailable('The measured trend does not support a finite cycle estimate.');
  }
  if (crossingCycle <= latest.completed_cycles) {
    return unavailable('The latest measurement remains above the target despite the fitted trend; more measurements are needed.');
  }
  const recommendedTotalCycles = Math.max(latest.completed_cycles, crossingCycle);
  return {
    status: 'estimated',
    reason: 'Estimate uses a least-squares trend through this device’s calibrated measurements; it is not a guarantee.',
    recommendedTotalCycles,
    estimatedRemainingCycles: recommendedTotalCycles - latest.completed_cycles,
  };
}

/**
 * @param {{
 *   deviceId?: string|null,
 *   cycles?: Array<{id?: string, device_id?: string, status?: string, final_turbidity?: number|null, completed_at?: string}>,
 *   calibration?: {clear_reference_adc?: number|null, cloudy_reference_adc?: number|null, clear_threshold_adc?: number|null, cloudy_threshold_adc?: number|null}|null
 * }} options
 */
export function estimateAdcCycleRecommendation({
  deviceId,
  cycles = [],
  calibration = null,
} = {}) {
  const scopedDeviceId = normalizeDeviceId(deviceId);
  if (!scopedDeviceId) return unavailable('Select an authorized device to evaluate a recommendation.');
  if (!Array.isArray(cycles)) return unavailable('Completed cycle measurements are unavailable.');
  if (cycles.some((cycle) => (
    cycle?.device_id && normalizeDeviceId(cycle.device_id) !== scopedDeviceId
  ))) {
    return unavailable('Cycles from another device cannot be used for this recommendation.');
  }

  const validation = validateSensorCalibration(calibration);
  if (!validation.valid) {
    return unavailable(validation.error || 'Capture and save clear and cloudy ADC references before estimating cycles.');
  }

  const completedRecords = cycles.filter((cycle) => cycle?.status === 'completed');
  const completed = getValidCompletedCycles(completedRecords, scopedDeviceId);
  if (completed.length !== completedRecords.length) {
    return unavailable('Completed cycle history contains invalid or duplicate records.');
  }
  if (completed.length < 3) {
    return unavailable('More completed cycles with actual sensor readings are needed.');
  }

  const points = [];
  const seenCycleIds = new Set();
  for (const cycle of completed) {
    const cycleId = String(cycle?.id || '');
    const adc = normalizeAdcValue(cycle?.final_turbidity);
    const completedAt = Date.parse(cycle?.completed_at || '');
    if (!cycleId
        || seenCycleIds.has(cycleId)
        || normalizeDeviceId(cycle?.device_id) !== scopedDeviceId
        || adc === null
        || !Number.isFinite(completedAt)) {
      return unavailable('Every completed cycle needs one device-scoped final ADC reading.');
    }
    seenCycleIds.add(cycleId);
    points.push({ adc, completedAt });
  }

  points.sort((left, right) => left.completedAt - right.completedAt);
  const clearThreshold = normalizeAdcValue(calibration.clear_threshold_adc);
  const distanceFromClear = (adc) => validation.direction === 'higher_is_clearer'
    ? Math.max(0, clearThreshold - adc)
    : Math.max(0, adc - clearThreshold);
  const distances = points.map((point) => distanceFromClear(point.adc));
  const latestDistance = distances[distances.length - 1];
  if (latestDistance === 0) {
    return {
      status: 'target_reached',
      reason: 'The captured clear-reference threshold has been reached; this does not establish water safety.',
      recommendedTotalCycles: completed.length,
      estimatedRemainingCycles: 0,
    };
  }

  if (latestDistance >= distances[distances.length - 2]) {
    return unavailable('The latest completed cycle did not move toward the captured clear-reference threshold.');
  }

  const meanIndex = (points.length - 1) / 2;
  const meanDistance = distances.reduce((sum, value) => sum + value, 0) / distances.length;
  let variance = 0;
  let covariance = 0;
  distances.forEach((distance, index) => {
    const indexDelta = index - meanIndex;
    variance += indexDelta * indexDelta;
    covariance += indexDelta * (distance - meanDistance);
  });
  if (!variance) return unavailable('Distinct completed-cycle measurements are needed to estimate a trend.');

  const slope = covariance / variance;
  if (slope >= 0) return unavailable('The completed-cycle readings do not show improvement toward the captured clear reference.');

  const intercept = meanDistance - slope * meanIndex;
  const crossingIndex = Math.ceil(-intercept / slope);
  const latestIndex = points.length - 1;
  if (!Number.isSafeInteger(crossingIndex) || crossingIndex <= latestIndex) {
    return unavailable('The measured trend does not support a reliable remaining-cycle estimate.');
  }

  const estimatedRemainingCycles = crossingIndex - latestIndex;
  return {
    status: 'estimated',
    reason: 'Estimate uses completed-cycle raw ADC readings and the captured clear-reference threshold; it is not a guarantee or water-safety assessment.',
    recommendedTotalCycles: completed.length + estimatedRemainingCycles,
    estimatedRemainingCycles,
  };
}
