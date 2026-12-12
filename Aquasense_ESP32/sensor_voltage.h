#pragma once

#include <math.h>
#include <stdint.h>

inline float sensorOutputVoltageFromAdcMillivolts(
  float adcMillivolts,
  float dividerMultiplier
) {
  return adcMillivolts * dividerMultiplier / 1000.0f;
}

inline float updateSensorVoltageEma(
  float previousVoltage,
  float sampleVoltage,
  float alpha
) {
  return isfinite(previousVoltage)
    ? previousVoltage + alpha * (sampleVoltage - previousVoltage)
    : sampleVoltage;
}

inline int medianOfThree(int first, int second, int third) {
  if (first > second) {
    const int temporary = first;
    first = second;
    second = temporary;
  }
  if (second > third) {
    const int temporary = second;
    second = third;
    third = temporary;
  }
  if (first > second) second = first;
  return second;
}

inline uint8_t advanceStableWindowCount(uint8_t count, float previousV, float currentV, float maxStepV, uint8_t required) {
  if (!isfinite(previousV)) return 1;
  if (!isfinite(currentV) || fabsf(currentV - previousV) > maxStepV) return 1;
  return count < required ? count + 1 : required;
}
