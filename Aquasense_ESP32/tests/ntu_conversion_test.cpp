#include <cassert>
#include <cmath>
#include <limits>

#include "../config.h"
#include "../ntu_conversion.h"
#include "../sensor_voltage.h"

int main() {
  static_assert(
    TURBIDITY_NTU_CALIBRATED == 0,
    "The calibration flag must remain false until the conversion curve is validated against reference solutions.");

  assert(calculateNTU(0.00f, 5.00f) == 3000.0f);
  assert(std::fabs(calculateNTU(1.00f, 4.18f) - 1908.0f) < 0.5f);
  assert(std::fabs(calculateNTU(3.50f, 4.18f) - 408.0f) < 0.5f);
  assert(calculateNTU(4.18f, 4.18f) == 0.0f);
  assert(calculateNTU(4.20f, 4.18f) == 0.0f);
  assert(calculateNTU(0.0f, 5.00f) == 3000.0f);
  assert(calculateNTU(3.50f, 4.18f) < calculateNTU(3.50f, 4.20f));
  assert(isValidCleanWaterVoltage(3.00f));
  assert(!isValidCleanWaterVoltage(2.99f));
  assert(isValidCleanWaterVoltage(TURBIDITY_V_CLEAR_VOLTS));
  assert(calculateNTU(TURBIDITY_V_CLEAR_VOLTS, TURBIDITY_V_CLEAR_VOLTS) == 0.0f);
  const float filteredCloudyVoltage = updateSensorVoltageEma(
    TURBIDITY_V_CLEAR_VOLTS, 3.70f, TURBIDITY_EMA_ALPHA);
  assert(filteredCloudyVoltage < TURBIDITY_V_CLEAR_VOLTS);
  assert(calculateNTU(filteredCloudyVoltage, TURBIDITY_V_CLEAR_VOLTS) > 0.0f);
  assert(std::isnan(calculateNTU(3.5f, 0.0f)));
  assert(std::isnan(calculateNTU(3.5f, 2.99f)));
  assert(std::isnan(calculateNTU(3.5f, 2.49f)));
  assert(std::isnan(calculateNTU(3.5f, 5.01f)));
  assert(std::isnan(calculateNTU(NAN, 4.18f)));
  assert(std::isnan(calculateNTU(std::numeric_limits<float>::infinity(), 4.18f)));
  assert(std::isnan(calculateNTU(5.01f, 4.18f)));
  const float adcInputMilliVolts = 4000.0f / TURBIDITY_DIVIDER_MULTIPLIER;
  const float reconstructedVoltage = sensorOutputVoltageFromAdcMillivolts(
    adcInputMilliVolts, TURBIDITY_DIVIDER_MULTIPLIER);
  assert(std::fabs(reconstructedVoltage - 4.0f) < 0.001f);
  assert(calculateNTU(reconstructedVoltage, 4.0f) == 0.0f);
  return 0;
}
