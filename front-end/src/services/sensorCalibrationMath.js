export const CLARITY_CALIBRATION_VERSION = 2;
export const LEGACY_PROVISIONAL_CLARITY_ENDPOINTS = Object.freeze({
  clear_reference_adc: 1242,
  cloudy_reference_adc: 1196,
});
export const CLARITY_CALIBRATION_ENDPOINTS = Object.freeze({
  clear_reference_adc: 1242,
  cloudy_reference_adc: 800,
});

export function createEmptySensorCalibration() {
  return {
    clear_reference_adc: null,
    cloudy_reference_adc: null,
    clear_reference_at: null,
    cloudy_reference_at: null,
    clear_threshold_adc: null,
    cloudy_threshold_adc: null,
    calibration_version: CLARITY_CALIBRATION_VERSION,
    updated_at: null,
  };
}

export function migrateSensorCalibration(value) {
  const calibration = { ...(value || {}) };
  const isLegacyVersion = calibration.calibration_version !== CLARITY_CALIBRATION_VERSION;
  const hasLegacyProvisionalEndpoints = Number(calibration.clear_reference_adc)
      === LEGACY_PROVISIONAL_CLARITY_ENDPOINTS.clear_reference_adc
    && Number(calibration.cloudy_reference_adc)
      === LEGACY_PROVISIONAL_CLARITY_ENDPOINTS.cloudy_reference_adc;

  if (hasLegacyProvisionalEndpoints) {
    calibration.cloudy_reference_adc = CLARITY_CALIBRATION_ENDPOINTS.cloudy_reference_adc;
    if (Number(calibration.cloudy_threshold_adc)
        === LEGACY_PROVISIONAL_CLARITY_ENDPOINTS.cloudy_reference_adc) {
      calibration.cloudy_threshold_adc = CLARITY_CALIBRATION_ENDPOINTS.cloudy_reference_adc;
    }
    calibration.cloudy_reference_at = null;
  }

  calibration.calibration_version = CLARITY_CALIBRATION_VERSION;
  return {
    calibration,
    migrated: isLegacyVersion || hasLegacyProvisionalEndpoints,
  };
}

export function normalizeAdcValue(value) {
  if (
    value === null
    || value === undefined
    || (typeof value === 'string' && value.trim() === '')
  ) return null;
  const adc = Number(value);
  return Number.isInteger(adc) && adc >= 0 && adc <= 4095 ? adc : null;
}

export function getAdcDirection(calibration) {
  const clearAdc = normalizeAdcValue(calibration?.clear_reference_adc);
  const cloudyAdc = normalizeAdcValue(calibration?.cloudy_reference_adc);
  if (clearAdc === null || cloudyAdc === null || clearAdc === cloudyAdc) return null;
  return clearAdc > cloudyAdc ? 'higher_is_clearer' : 'lower_is_clearer';
}

export function captureAdcReference(calibration, sample, rawAdc, capturedAt = new Date().toISOString()) {
  const adc = normalizeAdcValue(rawAdc);
  if (adc === null) throw new Error('The current sensor reading is not a valid raw ADC value.');
  if (sample !== 'clear' && sample !== 'cloudy') throw new Error('Choose a clear or cloudy reference sample.');

  const next = {
    ...createEmptySensorCalibration(),
    ...calibration,
    [`${sample}_reference_adc`]: adc,
    [`${sample}_reference_at`]: capturedAt,
    updated_at: capturedAt,
  };
  if (getAdcDirection(next)) {
    next.clear_threshold_adc = next.clear_reference_adc;
    next.cloudy_threshold_adc = next.cloudy_reference_adc;
  } else {
    next.clear_threshold_adc = null;
    next.cloudy_threshold_adc = null;
  }
  return next;
}

export function validateSensorCalibration(calibration) {
  const clearAdc = normalizeAdcValue(calibration?.clear_reference_adc);
  const cloudyAdc = normalizeAdcValue(calibration?.cloudy_reference_adc);
  const clearThreshold = normalizeAdcValue(calibration?.clear_threshold_adc);
  const cloudyThreshold = normalizeAdcValue(calibration?.cloudy_threshold_adc);
  const direction = getAdcDirection(calibration);

  if (direction === null || clearThreshold === null || cloudyThreshold === null) {
    return { valid: false, direction: null, error: 'Capture distinct clear and cloudy reference readings, then set both thresholds.' };
  }
  if (direction !== 'higher_is_clearer') {
    return { valid: false, direction, error: 'For this sensor, the Clear reference ADC must be higher than the Cloudy reference ADC.' };
  }
  if (direction === 'higher_is_clearer' && clearThreshold <= cloudyThreshold) {
    return { valid: false, direction, error: 'For these samples, the Clear threshold must be higher than the Cloudy threshold.' };
  }
  const referenceMinimum = Math.min(clearAdc, cloudyAdc);
  const referenceMaximum = Math.max(clearAdc, cloudyAdc);
  if ([clearThreshold, cloudyThreshold].some((threshold) => (
    threshold < referenceMinimum || threshold > referenceMaximum
  ))) {
    return { valid: false, direction, error: 'Keep both thresholds within the captured clear-to-cloudy ADC range.' };
  }
  return { valid: true, direction, error: '' };
}

export function validateSensorReferences(calibration) {
  const direction = getAdcDirection(calibration);
  return direction === null
    ? { valid: false, direction: null, error: 'Capture distinct clear and cloudy reference readings.' }
    : { valid: true, direction, error: '' };
}

export function classifyAdc(rawAdc, calibration) {
  const adc = normalizeAdcValue(rawAdc);
  const validation = validateSensorCalibration(calibration);
  if (adc === null || !validation.valid) return null;

  if (adc >= calibration.clear_threshold_adc) return 'Clear';
  if (adc <= calibration.cloudy_threshold_adc) return 'Cloudy';
  return 'Moderate';
}

export function calculateRelativeClarity(rawAdc, calibration) {
  return calculateClarityResult(rawAdc, calibration).percentage;
}

export function calculateClarityResult(rawAdc, calibration) {
  const hasClearReference = calibration?.clear_reference_adc !== null
    && calibration?.clear_reference_adc !== undefined
    && calibration?.clear_reference_adc !== '';
  const hasCloudyReference = calibration?.cloudy_reference_adc !== null
    && calibration?.cloudy_reference_adc !== undefined
    && calibration?.cloudy_reference_adc !== '';
  const hasInvalidReference = (hasClearReference
      && normalizeAdcValue(calibration.clear_reference_adc) === null)
    || (hasCloudyReference
      && normalizeAdcValue(calibration.cloudy_reference_adc) === null);
  const hasCapturedReferences = normalizeAdcValue(calibration?.clear_reference_adc) !== null
    && normalizeAdcValue(calibration?.cloudy_reference_adc) !== null;
  const validation = hasCapturedReferences ? validateSensorCalibration(calibration) : null;
  if (hasInvalidReference || (hasCapturedReferences && !validation?.valid)) {
    return {
      percentage: null,
      rawPercentage: null,
      calibrationSource: 'captured',
      status: 'invalid_calibration',
    };
  }

  const clearReference = validation?.valid
    ? calibration.clear_reference_adc
    : CLARITY_CALIBRATION_ENDPOINTS.clear_reference_adc;
  const cloudyReference = validation?.valid
    ? calibration.cloudy_reference_adc
    : CLARITY_CALIBRATION_ENDPOINTS.cloudy_reference_adc;
  const baseResult = {
    percentage: null,
    rawPercentage: null,
    calibrationSource: validation?.valid ? 'captured' : 'fixed',
  };

  if (rawAdc === null || rawAdc === undefined || (typeof rawAdc === 'string' && rawAdc.trim() === '')) {
    return { ...baseResult, status: 'unavailable' };
  }
  const adc = normalizeAdcValue(rawAdc);
  if (adc === null) return { ...baseResult, status: 'invalid_reading' };

  const unboundedNormalized = (adc - cloudyReference) / (clearReference - cloudyReference);
  const normalized = Math.max(0, Math.min(1, unboundedNormalized));
  const rawPercentage = normalized * 100;
  if (!Number.isFinite(rawPercentage)) {
    return { ...baseResult, status: 'invalid_calibration' };
  }
  return {
    ...baseResult,
    status: unboundedNormalized < 0
      ? 'below_range'
      : unboundedNormalized > 1
        ? 'above_range'
        : 'calibrated',
    normalized,
    rawPercentage,
    percentage: Math.round(rawPercentage * 100) / 100,
  };
}

export function getClarityStatusLabel(result) {
  switch (result?.status) {
    case 'calibrated': return 'Firmware-matched linear calibration';
    case 'below_range': return 'Below calibration range · 1% minimum displayed';
    case 'above_range': return 'Above calibration range · clamped to 100%';
    case 'invalid_reading': return 'Invalid sensor reading';
    case 'invalid_calibration': return 'Invalid calibration';
    case 'unavailable':
    default: return 'Waiting for a valid sensor reading';
  }
}

export function calculateClarityDisplay(rawAdc, calibration) {
  const result = calculateClarityResult(rawAdc, calibration);
  const displayPercentage = result.percentage === null
    ? null
    : Math.max(1, result.percentage);
  const barFillFlex = displayPercentage ?? 0;
  return {
    ...result,
    statusLabel: getClarityStatusLabel(result),
    percentageLabel: displayPercentage === null
      ? '--%'
      : `${Number(displayPercentage.toFixed(2))}%`,
    barFillFlex,
    barRemainingFlex: 100 - barFillFlex,
  };
}

export function normalizeSensorCalibration(value) {
  const calibration = {
    ...createEmptySensorCalibration(),
    ...(value || {}),
  };
  calibration.calibration_version = CLARITY_CALIBRATION_VERSION;
  for (const key of [
    'clear_reference_adc',
    'cloudy_reference_adc',
    'clear_threshold_adc',
    'cloudy_threshold_adc',
  ]) {
    if (calibration[key] === null || calibration[key] === '') {
      calibration[key] = null;
      continue;
    }
    const adc = normalizeAdcValue(calibration[key]);
    if (adc === null) {
      throw new Error(`${key} must be a whole-number ADC value from 0 to 4095.`);
    }
    calibration[key] = adc;
  }
  if (value && !Number.isFinite(Date.parse(value.updated_at))) {
    calibration.updated_at = null;
  }
  for (const key of ['clear_reference_at', 'cloudy_reference_at']) {
    if (value && !Number.isFinite(Date.parse(value[key]))) calibration[key] = null;
  }
  return calibration;
}
