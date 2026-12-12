#pragma once

// ESP32-S3 offline Wi-Fi Access Point. Change the password before deployment.
#define AQUASENSE_AP_SSID "AquaSense-ESP32"
#ifndef AQUASENSE_AP_PASSWORD
  #define AQUASENSE_AP_PASSWORD "AquaSense#Offline26"
#endif

// ESP32-S3 wiring
#define TURBIDITY_ADC_PIN 4
#define OLED_SDA_PIN 8
#define OLED_SCL_PIN 9
#define OLED_I2C_ADDRESS 0x3C

#define RGB_RED_PIN 5
#define RGB_GREEN_PIN 6
#define RGB_BLUE_PIN 7
#define AQUASENSE_RGB_COMMON_ANODE 0

// This board has one analog turbidity output connected to GPIO4.
// The legacy BLE mode characteristic is retained and reports analog mode.

// 10 kOhm and 5.1 kOhm in series from sensor AO to GPIO4; 20 kOhm from GPIO4 to GND.
// The sensor-output to ADC-input multiplier is (10k + 5.1k + 20k) / 20k = 1.755.
#define TURBIDITY_DIVIDER_MULTIPLIER 1.755f
// Mean of your clean-water readings: 3.90V, 3.91V, 3.92V.
// This is the firmware's clean-water reference for the NTU voltage correction.
#define TURBIDITY_V_CLEAR_VOLTS 3.91f
#define TURBIDITY_GOOD_MIN_VOLTS 3.90f
#define TURBIDITY_POOR_MAX_VOLTS 3.74f

// Water status is based on the existing calibrated clarity percentage (0-100%).
#define TURBIDITY_CLARITY_GOOD_MIN_PERCENT 80.0f
#define TURBIDITY_CLARITY_WARNING_MIN_PERCENT 50.0f
// Defaults match the clear-water ADC range observed on this ESP32-S3 setup.
// Users can still capture their own clear/cloudy references in Sensor Calibration.
#define CLARITY_CLEAR_REFERENCE_ADC 980
#define CLARITY_CLOUDY_REFERENCE_ADC 700

// Legacy SEN0189 polynomial defaults. Override curve and limits only with known-NTU standards.
#ifndef TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS
  #define TURBIDITY_NTU_REFERENCE_CLEAR_VOLTS 4.20f
#endif
#ifndef TURBIDITY_NTU_MIN_CALIBRATED_VOLTS
  #define TURBIDITY_NTU_MIN_CALIBRATED_VOLTS 2.563f
#endif
#ifndef TURBIDITY_NTU_MAX_VALUE
  #define TURBIDITY_NTU_MAX_VALUE 3000.0f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_A
  #define TURBIDITY_NTU_COEFFICIENT_A -1120.4f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_B
  #define TURBIDITY_NTU_COEFFICIENT_B 5742.3f
#endif
#ifndef TURBIDITY_NTU_COEFFICIENT_C
  #define TURBIDITY_NTU_COEFFICIENT_C -4352.9f
#endif

#define TURBIDITY_SAMPLE_COUNT 50
#define TURBIDITY_TRIM_COUNT 10
#define TURBIDITY_SAMPLE_INTERVAL_MS 5UL
#define TURBIDITY_MEDIAN_WINDOW_SIZE 3U
#define TURBIDITY_MAX_SPREAD_ADC 200
// Median + trimmed averaging reject spikes; a faster EMA shortens step response.
#define TURBIDITY_EMA_ALPHA 0.65f
// Each 50-sample window is about 250 ms; two stable windows reduce settle delay.
#define TURBIDITY_STABILITY_WINDOWS 2U
#define TURBIDITY_RAIL_LOW_MV 50
#define TURBIDITY_RAIL_HIGH_MV 3200
#define TURBIDITY_ADC_RAIL_HIGH_COUNTS 4090

// Keep disabled until thresholds have been measured on the assembled device.
// Raw ADC counts are never treated as NTU. Statuses are indicators, not safety claims.
#define TURBIDITY_CALIBRATED 0

// Firmware calculates the configured NTU estimate locally.
#ifndef TURBIDITY_NTU_CALIBRATED
  // Keep NTU disabled until validated with traceable reference solutions.
  #define TURBIDITY_NTU_CALIBRATED 0
#endif

#if TURBIDITY_NTU_CALIBRATED != 0 && TURBIDITY_NTU_CALIBRATED != 1
  #error "TURBIDITY_NTU_CALIBRATED must be 0 or 1."
#endif
#define TURBIDITY_ADC_HIGHER_IS_CLEARER 1
#define TURBIDITY_GOOD_LIMIT_ADC 0
#define TURBIDITY_POOR_LIMIT_ADC 0

// BLE GATT protocol
#define AQUASENSE_BLE_NAME "Aquasense-ESP32"
#define AQUASENSE_BLE_SERVICE "7a8e0001-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_SSID_CHAR "7a8e0002-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_PASSWORD_CHAR "7a8e0003-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_COMMAND_CHAR "7a8e0004-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_STATUS_CHAR "7a8e0005-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_TURBIDITY_CHAR "7a8e0006-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_CYCLE_CHAR "7a8e0007-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_MODE_CHAR "7a8e0008-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_ADMIN_CHALLENGE_CHAR "7a8e0009-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_ADMIN_AUTH_CHAR "7a8e000a-4d3b-4c2a-9f61-425541515345"
#define AQUASENSE_BLE_DEVICE_ID_CHAR "7a8e000b-4d3b-4c2a-9f61-425541515345"

#define BLE_TURBIDITY_NOTIFY_INTERVAL_MS 2000UL

// EMQX
#define AQUASENSE_MQTT_HOST "xcc10f2a.ala.asia-southeast1.emqxsl.com"
#define AQUASENSE_MQTT_PORT 8883
#define AQUASENSE_MQTT_PUBLISH_INTERVAL_MS 5000UL
#define AQUASENSE_MQTT_RECONNECT_INTERVAL_MS 10000UL
#define AQUASENSE_MQTT_QUEUE_CAPACITY 2000U

#if TURBIDITY_SAMPLE_COUNT < 3 || TURBIDITY_SAMPLE_COUNT > 255 || \
    TURBIDITY_TRIM_COUNT * 2 >= TURBIDITY_SAMPLE_COUNT
#error "Turbidity sample/trim configuration is invalid."
#endif

#if TURBIDITY_MEDIAN_WINDOW_SIZE != 3
#error "The turbidity median filter currently requires a three-sample window."
#endif

#if TURBIDITY_ADC_RAIL_HIGH_COUNTS < 1 || TURBIDITY_ADC_RAIL_HIGH_COUNTS > 4095
#error "ADC rail threshold must be a 12-bit ADC count."
#endif

#if TURBIDITY_CALIBRATED
  #if TURBIDITY_GOOD_LIMIT_ADC < 0 || TURBIDITY_GOOD_LIMIT_ADC > 4095 || \
      TURBIDITY_POOR_LIMIT_ADC < 0 || TURBIDITY_POOR_LIMIT_ADC > 4095
    #error "Calibrated turbidity limits must be 12-bit ADC counts."
  #endif
  #if TURBIDITY_ADC_HIGHER_IS_CLEARER && TURBIDITY_GOOD_LIMIT_ADC <= TURBIDITY_POOR_LIMIT_ADC
    #error "With higher-is-clearer calibration, GOOD limit must exceed POOR limit."
  #endif
  #if !TURBIDITY_ADC_HIGHER_IS_CLEARER && TURBIDITY_GOOD_LIMIT_ADC >= TURBIDITY_POOR_LIMIT_ADC
    #error "With lower-is-clearer calibration, GOOD limit must be below POOR limit."
  #endif
#endif