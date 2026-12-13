#pragma once

#include <math.h>
#include "config.h"

constexpr float AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS = TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS;
// Quadratic vertex is at ~2.563V (~3004.7 NTU); clamping here prevents a slight downward dip below 2.56V
constexpr float AQUASENSE_NTU_MIN_CALIBRATED_VOLTS = TURBIDITY_NTU_MIN_CALIBRATED_VOLTS;
constexpr float AQUASENSE_NTU_MIN_CLEAN_WATER_CALIBRATION_VOLTS = 3.0f;
constexpr float AQUASENSE_NTU_MAX_VALUE = TURBIDITY_NTU_MAX_VALUE;
constexpr float AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS = 5.00f;
constexpr float AQUASENSE_NTU_COEFFICIENT_A = TURBIDITY_NTU_COEFFICIENT_A;
constexpr float AQUASENSE_NTU_COEFFICIENT_B = TURBIDITY_NTU_COEFFICIENT_B;
constexpr float AQUASENSE_NTU_COEFFICIENT_C = TURBIDITY_NTU_COEFFICIENT_C;

// Tuned so lightly muddy water (~3.94V) reads ~185-230 NTU (92%-94% clarity)
constexpr float AQUASENSE_NTU_RESPONSE_EXPONENT = 1.05f;

inline bool isValidCleanWaterVoltage(float cleanWaterVoltage) {
  return isfinite(cleanWaterVoltage)
    && cleanWaterVoltage >= AQUASENSE_NTU_MIN_CLEAN_WATER_CALIBRATION_VOLTS
    && cleanWaterVoltage <= AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS;
}

inline float calculateNTU(float measuredVolt, float cleanWaterVoltage) {
  if (!isfinite(measuredVolt)
      || measuredVolt < 0.0f
      || measuredVolt > AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS
      || !isValidCleanWaterVoltage(cleanWaterVoltage)) {
    return NAN;
  }

  // At or above clean-water baseline = 0 NTU (100% clarity)
  if (measuredVolt >= cleanWaterVoltage) {
    return 0.0f;
  }

  // Shift measured sensor voltage so your calibrated cleanWaterVoltage aligns
  // with the DFRobot SEN0189 datasheet clear-water reference (4.20V).
  float equivalentVolt = AQUASENSE_NTU_REFERENCE_CLEAR_VOLTS - (cleanWaterVoltage - measuredVolt);

  // Clamp at the quadratic vertex (~2.563V) to prevent downward curve inversion in heavy mud
  if (equivalentVolt < AQUASENSE_NTU_MIN_CALIBRATED_VOLTS) {
    equivalentVolt = AQUASENSE_NTU_MIN_CALIBRATED_VOLTS;
  }

  float ntu = (AQUASENSE_NTU_COEFFICIENT_A * equivalentVolt * equivalentVolt)
            + (AQUASENSE_NTU_COEFFICIENT_B * equivalentVolt)
            + AQUASENSE_NTU_COEFFICIENT_C;

  if (!isfinite(ntu) || ntu <= 0.0f) {
    return 0.0f;
  }
  if (ntu > AQUASENSE_NTU_MAX_VALUE) {
    ntu = AQUASENSE_NTU_MAX_VALUE;
  }

  const float normalized = ntu / AQUASENSE_NTU_MAX_VALUE;
  const float adjustedNtu = powf(normalized, AQUASENSE_NTU_RESPONSE_EXPONENT) * AQUASENSE_NTU_MAX_VALUE;

  return adjustedNtu > AQUASENSE_NTU_MAX_VALUE ? AQUASENSE_NTU_MAX_VALUE : adjustedNtu;
}
