#include <cassert>
#include <cmath>

#include "../config.h"
#include "../sensor_voltage.h"

int main() {
  const float compensatedVoltage = sensorOutputVoltageFromAdcMillivolts(
    1000.0f, TURBIDITY_DIVIDER_MULTIPLIER);
  assert(std::fabs(compensatedVoltage - 1.755f) < 0.0001f);

  const float maxGpioVoltageAtFiveVoltsWithFivePercentResistors =
    5.0f * (20000.0f * 1.05f) /
    (10000.0f * 0.95f + 5100.0f * 0.95f + 20000.0f * 1.05f);
  assert(maxGpioVoltageAtFiveVoltsWithFivePercentResistors < 3.1f);

  assert(std::fabs(updateSensorVoltageEma(NAN, 3.72f, TURBIDITY_EMA_ALPHA) - 3.72f) < 0.0001f);
  assert(std::fabs(updateSensorVoltageEma(3.72f, 3.70f, TURBIDITY_EMA_ALPHA) - 3.707f) < 0.0001f);
  float stepResponse = 3.72f;
  for (int i = 0; i < 3; i++) {
    stepResponse = updateSensorVoltageEma(stepResponse, 3.70f, TURBIDITY_EMA_ALPHA);
  }
  assert(std::fabs(stepResponse - 3.70086f) < 0.0001f);
  assert(medianOfThree(1000, 1010, 4095) == 1010);
  assert(medianOfThree(4095, 1000, 1010) == 1010);
  assert(medianOfThree(1010, 4095, 1000) == 1010);
  assert(advanceStableWindowCount(0, NAN, 3.72f, TURBIDITY_MAX_STEP_VOLTS,
                                  TURBIDITY_STABILITY_WINDOWS) == 1);
  assert(advanceStableWindowCount(1, 3.72f, 3.70f, TURBIDITY_MAX_STEP_VOLTS,
                                  TURBIDITY_STABILITY_WINDOWS) == 2);
  assert(advanceStableWindowCount(2, 3.70f, 3.90f, TURBIDITY_MAX_STEP_VOLTS,
                                  TURBIDITY_STABILITY_WINDOWS) == 1);
  assert(advanceStableWindowCount(1, 3.90f, 3.91f, TURBIDITY_MAX_STEP_VOLTS,
                                  TURBIDITY_STABILITY_WINDOWS) == 2);

  return 0;
}
