import {
  calculateClarityDisplay,
  calculateClarityResult,
  calculateRelativeClarity,
  captureAdcReference,
  classifyAdc,
  createEmptySensorCalibration,
  getAdcDirection,
  migrateSensorCalibration,
  normalizeAdcValue,
  normalizeSensorCalibration,
  validateSensorCalibration,
} from "./sensorCalibrationMath.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("ADC direction is derived from captured reference values, not assumed", () => {
  assert(normalizeAdcValue(0) === 0, "ADC zero is a valid numeric reading");
  assert(normalizeAdcValue(null) === null, "null must remain a missing reading, not become ADC zero");

  const higherClearer = {
    clear_reference_adc: 3000,
    cloudy_reference_adc: 1000,
    clear_threshold_adc: 3000,
    cloudy_threshold_adc: 1000,
  };
  const lowerClearer = {
    clear_reference_adc: 800,
    cloudy_reference_adc: 2400,
    clear_threshold_adc: 800,
    cloudy_threshold_adc: 2400,
  };
  assert(getAdcDirection(higherClearer) === "higher_is_clearer", "higher clear sample ADC must establish higher-is-clearer");
  assert(getAdcDirection(lowerClearer) === "lower_is_clearer", "lower clear sample ADC must establish lower-is-clearer");
  assert(getAdcDirection({ ...higherClearer, clear_reference_adc: 1000 }) === null, "identical references cannot establish direction");
  assert(getAdcDirection({ clear_reference_adc: 3000, cloudy_reference_adc: null }) === null, "one reference cannot establish direction");
  assert(classifyAdc(2500, { clear_reference_adc: 3000, cloudy_reference_adc: null }) === null, "one reference cannot classify readings");
});

Deno.test("classification uses only validated, user-captured ADC thresholds", () => {
  const calibration = {
    clear_reference_adc: 3000,
    cloudy_reference_adc: 1000,
    clear_threshold_adc: 2800,
    cloudy_threshold_adc: 1200,
  };
  assert(classifyAdc(3000, calibration) === "Clear", "readings above the clear threshold should be Clear");
  assert(classifyAdc(2000, calibration) === "Moderate", "readings between thresholds should be Moderate");
  assert(classifyAdc(1000, calibration) === "Cloudy", "readings below the cloudy threshold should be Cloudy");
  assert(classifyAdc(4096, calibration) === null, "invalid ADC values must not be classified");
  assert(classifyAdc(2000, { ...calibration, clear_threshold_adc: 900 }) === null, "reversed thresholds must not be classified");
  const reversed = {
    clear_reference_adc: 700,
    cloudy_reference_adc: 2600,
    clear_threshold_adc: 900,
    cloudy_threshold_adc: 2400,
  };
  assert(!validateSensorCalibration(reversed).valid, "calibration must preserve the higher-ADC-is-clearer direction");
  assert(classifyAdc(700, reversed) === null, "reversed sensor direction must not be classified");
});

Deno.test("capturing reference samples keeps raw ADC and initializes boundaries from measured values", () => {
  const clear = captureAdcReference({}, "clear", 2800, "2026-01-01T00:00:00Z");
  assert(clear.clear_reference_adc === 2800, "clear reference must store the measured ADC");
  const complete = captureAdcReference(clear, "cloudy", 1200, "2026-01-01T00:01:00Z");
  assert(complete.clear_threshold_adc === 2800, "clear boundary should start at its captured sample");
  assert(complete.cloudy_threshold_adc === 1200, "cloudy boundary should start at its captured sample");
  assert(validateSensorCalibration(complete).valid, "distinct reference readings should produce valid defaults");
});

Deno.test("captured ADC references control relative clarity when valid", () => {
  const captured = {
    clear_reference_adc: 3000,
    cloudy_reference_adc: 1000,
    clear_threshold_adc: 3000,
    cloudy_threshold_adc: 1000,
  };
  assert(calculateRelativeClarity(3000, captured) === 100, "captured clear sample must reach 100 percent");
  assert(calculateRelativeClarity(2000, captured) === 50, "midpoint between captured samples must be 50 percent");
  assert(calculateRelativeClarity(1000, captured) === 0, "captured cloudy sample must reach 0 percent");
  assert(calculateClarityResult(2000, captured).calibrationSource === "captured", "custom references must be identified as captured");
  const reversed = {
    clear_reference_adc: 700,
    cloudy_reference_adc: 1200,
    clear_threshold_adc: 700,
    cloudy_threshold_adc: 1200,
  };
  assert(calculateClarityResult(1000, reversed).status === "invalid_calibration", "unsupported reversed references must not produce a misleading percentage");
});

Deno.test("fixed calibration uses the linear 1242-to-800 ADC formula and clamps its endpoints", () => {
  const expected = [
    { adc: 1242, percentage: 100, status: "calibrated" },
    { adc: 1000, percentage: 45.25, status: "calibrated" },
    { adc: 800, percentage: 0, status: "calibrated" },
    { adc: 900, percentage: 22.62, status: "calibrated" },
    { adc: 1100, percentage: 67.87, status: "calibrated" },
    { adc: 700, percentage: 0, status: "below_range" },
    { adc: 1300, percentage: 100, status: "above_range" },
    { adc: 0, percentage: 0, status: "below_range" },
  ];
  expected.forEach(({ adc, percentage, status }) => {
    const result = calculateClarityResult(adc, {});
    assert(result.percentage === percentage, `ADC ${adc} should produce ${percentage}%`);
    assert(result.status === status, `ADC ${adc} should have status ${status}`);
  });

  const adc1000 = calculateClarityResult(1000, {});
  assert(
    adc1000.rawPercentage !== null && Math.abs(adc1000.rawPercentage - (200 / 442 * 100)) < 0.0001,
    "ADC 1000 must follow the exact linear formula",
  );

  const defaults = createEmptySensorCalibration();
  assert(defaults.clear_reference_adc === null && defaults.cloudy_reference_adc === null, "fixed defaults must not be stored as captured samples");
  const normalized = normalizeSensorCalibration({
    clear_reference_adc: 1242,
    cloudy_reference_adc: 800,
  });
  assert(normalized.clear_reference_adc === 1242, "normalization must preserve per-device clear references");
  assert(normalized.cloudy_reference_adc === 800, "normalization must preserve per-device cloudy references");

  let invalidCalibrationRejected = false;
  try {
    normalizeSensorCalibration({ clear_reference_adc: 5000, cloudy_reference_adc: 100 });
  } catch {
    invalidCalibrationRejected = true;
  }
  assert(invalidCalibrationRejected, "invalid saved endpoints must still be rejected by per-device storage validation");

  const legacy = migrateSensorCalibration({
    clear_reference_adc: 1242,
    cloudy_reference_adc: 1196,
    clear_threshold_adc: 1242,
    cloudy_threshold_adc: 1196,
    cloudy_reference_at: "2026-01-01T00:00:00Z",
  });
  assert(legacy.migrated, "old saved calibration must be version-migrated");
  assert(legacy.calibration.cloudy_reference_adc === 800, "old provisional cloudy endpoint must not override 800");
  assert(legacy.calibration.cloudy_threshold_adc === 800, "old threshold at the prior endpoint must migrate too");
  assert(legacy.calibration.cloudy_reference_at === null, "migration must not claim 800 was captured at the old endpoint time");

  const custom = migrateSensorCalibration({
    clear_reference_adc: 1300,
    cloudy_reference_adc: 700,
  });
  assert(custom.calibration.clear_reference_adc === 1300, "distinct saved user calibration must be preserved");
  assert(custom.calibration.cloudy_reference_adc === 700, "distinct saved cloudy calibration must be preserved");
});

Deno.test("the built-in clarity scale remains active until two captured references are valid", () => {
  assert(calculateRelativeClarity(1000, {}) === 45.25, "the default scale should preserve the current installation baseline");
  assert(calculateClarityResult(1000, { clear_reference_adc: 980 }).calibrationSource === "fixed", "one captured reference is not enough to replace the default scale");
});

Deno.test("clarity display stays within 1-100 percent while retaining the calibrated result", () => {
  const values = [
    { adc: 800, expected: 0, displayed: 1 },
    { adc: 911, expected: 25.11 },
    { adc: 1021, expected: 50 },
    { adc: 1132, expected: 75.11 },
    { adc: 1242, expected: 100 },
  ];
  values.forEach(({ adc, expected, displayed = expected }) => {
    const display = calculateClarityDisplay(adc, {});
    assert(
      display.percentage === expected
        && display.percentageLabel === `${displayed}%`
        && display.barFillFlex === displayed
        && display.barRemainingFlex === 100 - displayed,
      `ADC ${adc} should preserve ${expected}% calibrated data and display ${displayed}%`,
    );
  });
  const belowRange = calculateClarityDisplay(0, {});
  assert(
    belowRange.percentage === 0
      && belowRange.percentageLabel === '1%'
      && belowRange.barFillFlex === 1,
    'a valid zero-floor result must keep its raw value while displaying the required 1% minimum',
  );
  const invalid = calculateClarityDisplay(4096, {});
  assert(
    invalid.percentage === null
      && invalid.percentageLabel === '--%'
      && invalid.barFillFlex === 0,
    'invalid sensor readings must remain unavailable',
  );
  const uncalibrated = calculateClarityDisplay(null, {});

  assert(
    uncalibrated.percentage === null
      && uncalibrated.percentageLabel === "--%"
      && uncalibrated.barFillFlex === 0
      && uncalibrated.barRemainingFlex === 100,
    "missing calibration must not create a percentage or fill",
  );
  const slightlyCloudy = calculateClarityDisplay(1000, {});
  assert(
    slightlyCloudy.percentage === 45.25
      && slightlyCloudy.percentageLabel === '45.25%'
      && slightlyCloudy.barFillFlex === 45.25,
    "ADC 1000 label and progress fill must preserve the same two-decimal percentage",
  );
});
