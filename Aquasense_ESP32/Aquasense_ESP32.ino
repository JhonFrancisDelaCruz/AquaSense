// AquaSense - ESP32-S3 analog turbidity monitor (offline Wi-Fi Access Point only)

#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <ctype.h>
#include <Preferences.h>
#include <sys/time.h>

#include "config.h"
#include "sensor_voltage.h"
#include "ntu_conversion.h"
#include "secrets.h"

// ===================== CONFIGURATION =====================

// ---- Pins ----
const int     SENSOR_PIN = TURBIDITY_ADC_PIN;
const int     SDA_PIN    = OLED_SDA_PIN;
const int     SCL_PIN    = OLED_SCL_PIN;
const uint8_t OLED_ADDR  = OLED_I2C_ADDRESS;
const int     RED_PIN    = RGB_RED_PIN;
const int     GREEN_PIN  = RGB_GREEN_PIN;
const int     BLUE_PIN   = RGB_BLUE_PIN;

const bool RGB_COMMON_ANODE = AQUASENSE_RGB_COMMON_ANODE;

const int NUM_SAMPLES = TURBIDITY_SAMPLE_COUNT;
const int TRIM_COUNT  = TURBIDITY_TRIM_COUNT;

// ---- Timing ----
const unsigned long OLED_PERIOD_MS = 500;

// ===================== STATE =====================

Adafruit_SSD1306 display(128, 64, &Wire, -1);
Preferences prefs;
String provisionedDeviceId = AQUASENSE_DEVICE_ID;
String provisionedDeviceSecret = AQUASENSE_DEVICE_SECRET;
float rgbMuddyNtuThreshold = TURBIDITY_WARNING_MAX_NTU;
float rgbClearNtuThreshold = TURBIDITY_GOOD_MAX_NTU;

WebServer offlineHttpServer(80);
bool offlineHttpServerReady = false;
unsigned long lastAppHttpRequestMs = 0;

String provisioningSerialBuffer = "";

// Storage
bool oledOk = false;

// Local filtration cycle state
bool localCycleActive = false;
uint32_t localCycleNumber = 0;
float localCycleInitialNtu = NAN;
float localCycleFinalNtu = NAN;
unsigned long localCycleStartedEpoch = 0;
unsigned long localCycleEndedEpoch = 0;
String localCycleState = "idle";
String localCycleMode = "offline";
String localCycleLastStartOpId = "";
String localCycleLastEndOpId = "";

// Sensor sampling (milliVolts from analogReadMilliVolts)
int sampleBufMv[NUM_SAMPLES];
int sampleBufMedianMv[NUM_SAMPLES];
int medianMvWindow[TURBIDITY_MEDIAN_WINDOW_SIZE] = {};
uint8_t medianMvSampleCount = 0;
uint8_t medianMvWriteIndex = 0;
uint8_t sampleIdx = 0;
unsigned long lastSampleMs = 0;

// Latest sensor reading
float latestGpio4Mv = NAN;
int latestSpreadMv = 0;
float latestSensorV = NAN;     // reconstructed, unfiltered SEN0189 AO voltage
float cleanWaterReferenceVolts = TURBIDITY_V_CLEAR_VOLTS; // persisted clean-water baseline
float latestMedianSensorV = NAN;
float latestFilteredSensorV = NAN;
float latestEmaStepV = NAN;
float latestRawNtu = NAN;      // calculated from the unfiltered window-average voltage
float latestNtu = NAN;         // calculated from the filtered sensor voltage
float latestClarityPercentage = NAN; // derived from calculated NTU only
bool  latestValid = false;
const char* invalidWhy = "Starting";
const char* latestStatusStr = "Starting";
float previousWindowSensorV = NAN;
uint8_t stableWindowCount = 0;

// OLED refresh
unsigned long lastOledMs = 0;

// ===================== FUNCTION DECLARATIONS =====================
void startOfflineAccessPoint();
void handleOfflineHttpRequests();
void sendOfflineJson(int statusCode, const String& body);
void loadLocalCycleState();
void saveLocalCycleState();
void readTurbiditySensor();
void filterSensorReadings();
const char* classifyWaterQuality(float ntu);
bool isUuidV4(const String& value);
bool isHexField(const String& value, size_t expectedLength);
void updateOLED();
void setRgbColor(uint8_t r, uint8_t g, uint8_t b);
void updateRgbStatus();
bool isTimeSynced();
void handleProvisioningSerial();

// ===================== SETUP / LOOP =====================

void handleProvisioningSerial() {
  while (Serial.available() > 0) {
    const char character = static_cast<char>(Serial.read());
    if (character == '\n' || character == '\r') {
      provisioningSerialBuffer.trim();
      if (provisioningSerialBuffer.equalsIgnoreCase("CALIBRATE_CLEAR")) {
        if (!latestValid || !std::isfinite(latestFilteredSensorV) || !isValidCleanWaterVoltage(latestFilteredSensorV)) {
          Serial.println("CALIBRATION_FAIL|WAIT_FOR_STABLE_CLEAN_WATER");
        } else if (!prefs.putFloat("clear_water_v", latestFilteredSensorV)) {
          Serial.println("CALIBRATION_FAIL|SAVE");
        } else {
          cleanWaterReferenceVolts = latestFilteredSensorV;
          Serial.println("CALIBRATION_OK|baseline=0.00_NTU");
        }
      } else if (provisioningSerialBuffer.startsWith("PROVISION|")) {
        const String payload = provisioningSerialBuffer.substring(10);
        const int separator = payload.indexOf('|');
        if (separator <= 0) {
          Serial.println("PROVISION_FAIL|FORMAT");
        } else {
          String deviceId = payload.substring(0, separator);
          String deviceSecret = payload.substring(separator + 1);
          deviceId.trim();
          deviceSecret.trim();
          deviceId.toLowerCase();
          if (!isUuidV4(deviceId)) {
            Serial.println("PROVISION_FAIL|UUID");
          } else if (!isHexField(deviceSecret, 64)) {
            Serial.println("PROVISION_FAIL|SECRET");
          } else {
            if (!prefs.putString("device_id", deviceId) ||
                !prefs.putString("device_secret", deviceSecret)) {
              Serial.println("PROVISION_FAIL|SAVE");
            } else {
              provisionedDeviceId = deviceId;
              provisionedDeviceSecret = deviceSecret;
              Serial.println("PROVISION_OK|" + provisionedDeviceId);
            }
          }
        }
      } else if (provisioningSerialBuffer.length() > 0) {
        Serial.println("PROVISION_FAIL|COMMAND");
      }
      provisioningSerialBuffer = "";
    } else if (provisioningSerialBuffer.length() < 110) {
      provisioningSerialBuffer += character;
    } else {
      provisioningSerialBuffer = "";
      Serial.println("PROVISION_FAIL|FORMAT");
    }
  }
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("\n=== Aquasense ESP32-S3 starting (Wi-Fi AP Mode) ===");

  pinMode(RED_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(BLUE_PIN, OUTPUT);
  setRgbColor(0, 0, 255); // Blue on startup

  prefs.begin("aquasense", false);
  cleanWaterReferenceVolts = prefs.getFloat("clear_water_v", TURBIDITY_V_CLEAR_VOLTS);
  if (!isValidCleanWaterVoltage(cleanWaterReferenceVolts)) cleanWaterReferenceVolts = TURBIDITY_V_CLEAR_VOLTS;

  rgbMuddyNtuThreshold = prefs.getFloat("rgb_muddy_ntu", TURBIDITY_WARNING_MAX_NTU);
  rgbClearNtuThreshold = prefs.getFloat("rgb_clear_ntu", TURBIDITY_GOOD_MAX_NTU);
  if (!std::isfinite(rgbMuddyNtuThreshold) || !std::isfinite(rgbClearNtuThreshold) ||
      rgbClearNtuThreshold < 0.0f || rgbMuddyNtuThreshold <= rgbClearNtuThreshold ||
      rgbMuddyNtuThreshold > AQUASENSE_NTU_MAX_VALUE) {
    rgbMuddyNtuThreshold = TURBIDITY_WARNING_MAX_NTU;
    rgbClearNtuThreshold = TURBIDITY_GOOD_MAX_NTU;
  }

  provisionedDeviceId = prefs.getString("device_id", AQUASENSE_DEVICE_ID);
  provisionedDeviceSecret = prefs.getString("device_secret", AQUASENSE_DEVICE_SECRET);
  if (provisionedDeviceId.length() != 36 ||
      provisionedDeviceSecret.length() < 32) {
    provisionedDeviceId = AQUASENSE_DEVICE_ID;
    provisionedDeviceSecret = AQUASENSE_DEVICE_SECRET;
  }
  loadLocalCycleState();

  analogReadResolution(12);
  analogSetPinAttenuation(SENSOR_PIN, ADC_11db);

  Wire.begin(SDA_PIN, SCL_PIN);
  if (display.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR)) {
    oledOk = true;
    display.clearDisplay();
    display.setTextColor(SSD1306_WHITE);
    display.setTextSize(2);
    display.setCursor(0, 20);
    display.println("Aquasense");
    display.display();
  } else {
    Serial.println("[OLED] init failed - continuing without display");
  }

  Serial.printf("[INFO] Analog sensor input on GPIO%d\n", SENSOR_PIN);
  startOfflineAccessPoint();
  Serial.println("[WIFI] Offline mode: Access Point only, no router or internet needed.");
}

void loop() {
  handleProvisioningSerial();
  readTurbiditySensor();
  handleOfflineHttpRequests();
  updateOLED();
  updateRgbStatus();
  delay(1);
}

// ===================== WI-FI HTTP API =====================

void sendOfflineJson(int statusCode, const String& body) {
  lastAppHttpRequestMs = millis();
  offlineHttpServer.sendHeader("Access-Control-Allow-Origin", "*");
  offlineHttpServer.sendHeader("Cache-Control", "no-store");
  offlineHttpServer.send(statusCode, "application/json", body);
}

void startOfflineAccessPoint() {
  WiFi.mode(WIFI_AP);
  const bool started = WiFi.softAP(AQUASENSE_AP_SSID, AQUASENSE_AP_PASSWORD);
  if (!started) {
    Serial.println("[AP] Failed to start AquaSense offline hotspot");
    return;
  }

  offlineHttpServer.on("/api/v1/sensor/settings", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\",\"muddy_ntu\":" + String(rgbMuddyNtuThreshold, 2);
    body += ",\"clear_ntu\":" + String(rgbClearNtuThreshold, 2);
    body += ",\"ntu_lower_is_clearer\":true}";
    sendOfflineJson(200, body);
  });

  offlineHttpServer.on("/api/v1/sensor/settings", HTTP_POST, []() {
    if (!offlineHttpServer.hasArg("muddy_ntu") || !offlineHttpServer.hasArg("clear_ntu")) {
      sendOfflineJson(400, "{\"error\":\"missing_thresholds\"}");
      return;
    }
    const float muddy = offlineHttpServer.arg("muddy_ntu").toFloat();
    const float clear = offlineHttpServer.arg("clear_ntu").toFloat();
    if (!std::isfinite(muddy) || !std::isfinite(clear) ||
        clear < 0.0f || muddy > AQUASENSE_NTU_MAX_VALUE ||
        muddy <= clear) {
      sendOfflineJson(400, "{\"error\":\"invalid_thresholds\",\"message\":\"Clear NTU must be lower than muddy NTU and both must be within the supported NTU range.\"}");
      return;
    }
    if (!prefs.putFloat("rgb_muddy_ntu", muddy) ||
        !prefs.putFloat("rgb_clear_ntu", clear)) {
      sendOfflineJson(500, "{\"error\":\"settings_save_failed\"}");
      return;
    }

    rgbMuddyNtuThreshold = muddy;
rgbClearNtuThreshold = clear;
sendOfflineJson(200, "{"success":true}");
});
offlineHttpServer.on("/api/v1/status", HTTP_GET,  {
const bool sensorReady = latestValid && std::isfinite(latestNtu);
String body = "{"connected":true,"sensor_connected":";
body += sensorReady ? "true" : "false";
body += ","wifi_ap":true,"internet":false}";
sendOfflineJson(200, body);
});
offlineHttpServer.on("/api/v1/readings/current", HTTP_GET,  {
String body = "{"device_id":"" + provisionedDeviceId + "",";
body += ""valid":" + String(latestValid ? "true" : "false");
const bool hasNtu = latestValid && std::isfinite(latestNtu) &&
latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
const bool hasClarity = hasNtu && std::isfinite(latestClarityPercentage);
body += ","ntu_value":";
body += hasNtu ? String(latestNtu, 2) : "null";
body += ","clarity_percentage":";
body += hasClarity ? String(latestClarityPercentage, 1) : "null";
body += ","water_status":"" + String(latestStatusStr) + """;
body += ","data_source":"physical_sensor"";
body += ","created_at_epoch":" + String(isTimeSynced() ? static_cast(time(nullptr)) : 0UL);
body += "}";
sendOfflineJson(hasNtu ? 200 : 503, body);
});
offlineHttpServer.on("/api/v1/device", HTTP_GET,  {
String body = "{"device_id":"" + provisionedDeviceId + """;
body += ","name":"AquaSense-ESP32","firmware":"esp32-s3"";
body += ","ap_ssid":"" + String(AQUASENSE_AP_SSID) + """;
body += ","ap_ip":"" + WiFi.softAPIP().toString() + ""}";
sendOfflineJson(200, body);
});
offlineHttpServer.on("/api/v1/cycles", HTTP_GET,  {
String body = "{"device_id":"" + provisionedDeviceId + "","active":";
body += localCycleActive ? "true" : "false";
body += ","cycle_number":" + String(localCycleNumber);
body += ","status":"" + localCycleState + """;
body += ","initial_ntu":" + (std::isfinite(localCycleInitialNtu) ? String(localCycleInitialNtu, 2) : "null");
body += ","final_ntu":" + (std::isfinite(localCycleFinalNtu) ? String(localCycleFinalNtu, 2) : "null");
body += ","started_at_epoch":" + String(localCycleStartedEpoch);
body += ","completed_at_epoch":" + String(localCycleEndedEpoch);
body += ","start_operation_id":"" + localCycleLastStartOpId + """;
body += ","end_operation_id":"" + localCycleLastEndOpId + ""}";
sendOfflineJson(200, body);
});
offlineHttpServer.on("/api/v1/cycles/action", HTTP_POST,  {
String action = offlineHttpServer.arg("action");
String operationId = offlineHttpServer.arg("operation_id");
action.trim();
operationId.trim();
if (!isUuidV4(operationId) ||
(action != "start" && action != "complete" && action != "cancel")) {
sendOfflineJson(400, "{"error":"invalid_cycle_command"}");
return;
}
if (action == "start") {
if (operationId == localCycleLastStartOpId) {
sendOfflineJson(200, "{"success":true,"operation_id":"" + operationId + "","status":"" + localCycleState + ""}");
return;
}
if (localCycleActive) {
sendOfflineJson(409, "{"error":"cycle_already_active"}");
return;
}
localCycleNumber++;
localCycleActive = true;
localCycleState = "in_progress";
localCycleStartedEpoch = isTimeSynced() ? static_cast(time(nullptr)) : 0UL;
localCycleEndedEpoch = 0;
localCycleInitialNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
localCycleFinalNtu = NAN;
localCycleLastStartOpId = operationId;
localCycleLastEndOpId = "";
} else {
const String expectedState = action == "complete" ? "completed" : "cancelled";
if (operationId == localCycleLastEndOpId && localCycleState == expectedState) {
sendOfflineJson(200, "{"success":true,"operation_id":"" + operationId + "","status":"" + localCycleState + ""}");
return;
}
if (!localCycleActive) {
sendOfflineJson(409, "{"error":"no_active_cycle"}");
return;
}
localCycleActive = false;
localCycleState = expectedState;
localCycleEndedEpoch = isTimeSynced() ? static_cast(time(nullptr)) : 0UL;
localCycleFinalNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
localCycleLastEndOpId = operationId;
}
saveLocalCycleState();
String response = "{"success":true,"device_id":"" + provisionedDeviceId + "",";
response += ""operation_id":"" + operationId + "","active":";
response += localCycleActive ? "true" : "false";
response += ","cycle_number":" + String(localCycleNumber);
response += ","status":"" + localCycleState + ""}";
sendOfflineJson(200, response);
});
offlineHttpServer.onNotFound( {
sendOfflineJson(404, "{"error":"not_found"}");
});
offlineHttpServer.begin();
offlineHttpServerReady = true;
Serial.printf("[AP] %s started at %s\n", AQUASENSE_AP_SSID, WiFi.softAPIP().toString().c_str());
}
void handleOfflineHttpRequests() {
if (offlineHttpServerReady) offlineHttpServer.handleClient();
}
bool isTimeSynced() {
return time(nullptr) > 1700000000;
}
void loadLocalCycleState() {
localCycleActive = prefs.getBool("cyc_act", false);
localCycleNumber = prefs.getUInt("cyc_num", 0);
localCycleInitialNtu = prefs.getFloat("cyc_init_ntu", NAN);
localCycleFinalNtu = prefs.getFloat("cyc_fin_ntu", NAN);
localCycleStartedEpoch = prefs.getULong("cyc_st", 0);
localCycleEndedEpoch = prefs.getULong("cyc_end", 0);
localCycleState = prefs.getString("cyc_st_str", localCycleActive ? "in_progress" : "idle");
localCycleMode = prefs.getString("cyc_mode", "offline");
localCycleLastStartOpId = prefs.getString("cyc_sop", "");
localCycleLastEndOpId = prefs.getString("cyc_eop", "");
if (localCycleState != "idle" && localCycleState != "in_progress" &&
localCycleState != "completed" && localCycleState != "cancelled") {
localCycleState = localCycleActive ? "in_progress" : "idle";
}
localCycleActive = localCycleActive || localCycleState == "in_progress";
if (localCycleActive) {
localCycleState = "in_progress";
if (localCycleNumber == 0) localCycleNumber = 1;
}
if (localCycleMode != "online" && localCycleMode != "offline") localCycleMode = "offline";
if (!localCycleLastStartOpId.isEmpty() && !isUuidV4(localCycleLastStartOpId)) {
localCycleLastStartOpId = "";
}
if (!localCycleLastEndOpId.isEmpty() && !isUuidV4(localCycleLastEndOpId)) {
localCycleLastEndOpId = "";
}
}
void saveLocalCycleState() {
prefs.putBool("cyc_act", localCycleActive);
prefs.putUInt("cyc_num", localCycleNumber);
prefs.putFloat("cyc_init_ntu", localCycleInitialNtu);
prefs.putFloat("cyc_fin_ntu", localCycleFinalNtu);
prefs.putULong("cyc_st", localCycleStartedEpoch);
prefs.putULong("cyc_end", localCycleEndedEpoch);
prefs.putString("cyc_st_str", localCycleState);
prefs.putString("cyc_mode", localCycleMode);
prefs.putString("cyc_sop", localCycleLastStartOpId);
prefs.putString("cyc_eop", localCycleLastEndOpId);
}
// ===================== RGB LED =====================
void setRgbColor(uint8_t r, uint8_t g, uint8_t b) {
const bool on = !RGB_COMMON_ANODE;
digitalWrite(RED_PIN,   r ? on : !on);
digitalWrite(GREEN_PIN, g ? on : !on);
digitalWrite(BLUE_PIN,  b ? on : !on);
}
void updateRgbStatus() {
if (!latestValid || !std::isfinite(latestNtu) ||
latestNtu < 0.0f || latestNtu > AQUASENSE_NTU_MAX_VALUE) {
setRgbColor(0, 0, 255); // Blue: standby or unavailable sensor
return;
}
// NTU is the sole input to water-quality LED decisions: lower NTU is clearer.
if (latestNtu <= rgbClearNtuThreshold) {
setRgbColor(0, 255, 0); // Green: clear
} else if (latestNtu >= rgbMuddyNtuThreshold) {
setRgbColor(255, 0, 0); // Red: muddy
} else {
setRgbColor(0, 0, 255); // Blue: intermediate
}
}
// ===================== SENSOR =====================
void readTurbiditySensor() {
const unsigned long now = millis();
if (now - lastSampleMs < TURBIDITY_SAMPLE_INTERVAL_MS) return;
lastSampleMs = now;
const int rawMilliVolts = analogReadMilliVolts(SENSOR_PIN);
medianMvWindow[medianMvWriteIndex] = rawMilliVolts;
medianMvWriteIndex = (medianMvWriteIndex + 1) % TURBIDITY_MEDIAN_WINDOW_SIZE;
if (medianMvSampleCount < TURBIDITY_MEDIAN_WINDOW_SIZE) medianMvSampleCount++;
const int medianMilliVolts = medianMvSampleCount == TURBIDITY_MEDIAN_WINDOW_SIZE
? medianOfThree(
medianMvWindow[0],
medianMvWindow[1],
medianMvWindow[2])
: rawMilliVolts;
sampleBufMv[sampleIdx] = rawMilliVolts;
sampleBufMedianMv[sampleIdx++] = medianMilliVolts;
if (sampleIdx >= NUM_SAMPLES) {
sampleIdx = 0;
filterSensorReadings();
}
}
void filterSensorReadings() {
// Validate and filter only millivolt samples used to calculate sensor voltage.
int railSampleCount = 0;
for (int i = 0; i < NUM_SAMPLES; i++) {
if (sampleBufMv[i] <= TURBIDITY_RAIL_LOW_MV || sampleBufMv[i] >= TURBIDITY_RAIL_HIGH_MV) railSampleCount++;
}
for (int i = 1; i < NUM_SAMPLES; i++) {
const int keyMv = sampleBufMv[i];
int j = i - 1;
while (j >= 0 && sampleBufMv[j] > keyMv) {
sampleBufMv[j + 1] = sampleBufMv[j];
j--;
}
sampleBufMv[j + 1] = keyMv;
}
for (int i = 1; i < NUM_SAMPLES; i++) {
const int keyMedianMv = sampleBufMedianMv[i];
int j = i - 1;
while (j >= 0 && sampleBufMedianMv[j] > keyMedianMv) {
sampleBufMedianMv[j + 1] = sampleBufMedianMv[j];
j--;
}
sampleBufMedianMv[j + 1] = keyMedianMv;
}
long sumMv = 0;
long sumMedianMv = 0;
const int start = TRIM_COUNT;
const int end   = NUM_SAMPLES - TRIM_COUNT;
for (int i = start; i < end; i++) {
sumMv += sampleBufMv[i];
sumMedianMv += sampleBufMedianMv[i];
}
const float avgMilliVolts = static_cast(sumMv) / (end - start);
const float avgMedianMilliVolts = static_cast(sumMedianMv) / (end - start);
latestGpio4Mv     = avgMilliVolts;
latestSpreadMv    = sampleBufMv[end - 1] - sampleBufMv[start];
latestSensorV     = sensorOutputVoltageFromAdcMillivolts(
avgMilliVolts, TURBIDITY_DIVIDER_MULTIPLIER);
latestMedianSensorV = sensorOutputVoltageFromAdcMillivolts(
avgMedianMilliVolts, TURBIDITY_DIVIDER_MULTIPLIER);
if (railSampleCount > TRIM_COUNT ||
avgMilliVolts <= TURBIDITY_RAIL_LOW_MV ||
avgMilliVolts >= TURBIDITY_RAIL_HIGH_MV ||
!std::isfinite(latestSensorV) ||
latestSensorV > AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS ||
!std::isfinite(latestMedianSensorV) ||
latestMedianSensorV > AQUASENSE_SENSOR_MAX_OUTPUT_VOLTS) {
latestValid = false;
invalidWhy = "Check sensor";
latestStatusStr = "Check sensor";
latestFilteredSensorV = NAN;
latestEmaStepV = NAN;
latestRawNtu = NAN;
latestNtu = NAN;
latestClarityPercentage = NAN;
previousWindowSensorV = NAN;
stableWindowCount = 0;
} else if (latestSpreadMv > TURBIDITY_MAX_SPREAD_MV) {
latestValid = false;
invalidWhy = "Unstable";
latestStatusStr = "STABILIZING";
latestFilteredSensorV = NAN;
latestEmaStepV = NAN;
latestRawNtu = NAN;
latestNtu = NAN;
previousWindowSensorV = NAN;
stableWindowCount = 0;
} else {
const uint8_t nextStableWindowCount = advanceStableWindowCount(
stableWindowCount,
previousWindowSensorV,
latestSensorV,
TURBIDITY_MAX_STEP_VOLTS,
TURBIDITY_STABILITY_WINDOWS);
const float previousFilteredSensorV = latestFilteredSensorV;
if (nextStableWindowCount == 1) {
latestFilteredSensorV = latestMedianSensorV;
} else {
latestFilteredSensorV = updateSensorVoltageEma(
latestFilteredSensorV, latestMedianSensorV, TURBIDITY_EMA_ALPHA);
}
latestEmaStepV = std::isfinite(previousFilteredSensorV)
? latestFilteredSensorV - previousFilteredSensorV
: NAN;
stableWindowCount = nextStableWindowCount;
previousWindowSensorV = latestSensorV;
latestValid = stableWindowCount >= TURBIDITY_STABILITY_WINDOWS;
if (latestValid) {
invalidWhy = "OK";
latestStatusStr = "Calculating";
} else {
invalidWhy = "STABILIZING";
latestStatusStr = "STABILIZING";
}
}
// Calculate NTU first; all water-quality indicators are derived from NTU.
latestRawNtu = latestValid
? calculateNTU(latestSensorV, cleanWaterReferenceVolts)
: NAN;
latestNtu = latestValid
? calculateNTU(latestFilteredSensorV, cleanWaterReferenceVolts)
: NAN;
if (latestValid && std::isfinite(latestNtu) && latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE) {
latestClarityPercentage = constrain(100.0f * (1.0f - latestNtu / AQUASENSE_NTU_MAX_VALUE), 0.0f, 100.0f);
latestStatusStr = classifyWaterQuality(latestNtu);
} else {
latestClarityPercentage = NAN;
if (latestValid) latestStatusStr = "Uncalibrated";
}
// Serial Monitor diagnostic output
const float gpio4Volts = std::isfinite(latestGpio4Mv) ? (latestGpio4Mv / 1000.0f) : NAN;
if (latestValid && std::isfinite(latestNtu)) {
Serial.printf(
"[SENSOR] NTU=%.2f | Clarity=%.1f%% | SensorV=%.3fV (Raw=%.3fV) | GPIO4=%.3fV | ClearRef=%.3fV | Status=%s\n",
latestNtu,
latestClarityPercentage,
latestFilteredSensorV,
latestSensorV,
gpio4Volts,
cleanWaterReferenceVolts,
latestStatusStr
);
} else {
Serial.printf(
"[SENSOR] NTU=-- | Clarity=-- | SensorV=%.3fV | GPIO4=%.3fV | ClearRef=%.3fV | Status=%s\n",
latestSensorV,
gpio4Volts,
cleanWaterReferenceVolts,
latestStatusStr
);
}
}
// ===================== CLASSIFICATION =====================
const char* classifyWaterQuality(float ntu) {
if (!latestValid) return invalidWhy;
if (!std::isfinite(ntu) || ntu < 0.0f || ntu > AQUASENSE_NTU_MAX_VALUE) return "Uncalibrated";
if (ntu <= rgbClearNtuThreshold) return "Good";
if (ntu <= rgbMuddyNtuThreshold) return "Warning";
return "Poor";
}
// ===================== OLED =====================
void updateOLED() {
if (!oledOk) return;
const unsigned long now = millis();
if (now - lastOledMs < OLED_PERIOD_MS) return;
lastOledMs = now;
const bool appHttpRecent = lastAppHttpRequestMs != 0 && (now - lastAppHttpRequestMs) < 10000UL;
const bool appConnected = (WiFi.softAPgetStationNum() > 0) || appHttpRecent;
display.clearDisplay();
display.setTextColor(SSD1306_WHITE);
display.setTextSize(1);
display.setCursor(0, 1);
display.print("AquaSense");
if (appConnected) {
display.fillRect(74, 0, 54, 10, SSD1306_WHITE);
display.setTextColor(SSD1306_BLACK, SSD1306_WHITE);
display.setCursor(79, 1);
display.print("APP:OK");
display.setTextColor(SSD1306_WHITE);
} else {
display.setCursor(92, 1);
display.print(offlineHttpServerReady ? "AP:ON" : "AP:--");
}
display.drawLine(0, 11, 127, 11, SSD1306_WHITE);
const bool hasValidReading = latestValid && std::isfinite(latestNtu) &&
latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
int cleanPct = 0;
if (hasValidReading) {
const float rawPct = (1.0f - (latestNtu / AQUASENSE_NTU_MAX_VALUE)) * 100.0f;
cleanPct = static_cast(lroundf(rawPct));
if (cleanPct < 1) cleanPct = 1;
if (cleanPct > 100) cleanPct = 100;
}
display.setTextSize(2);
display.setCursor(0, 15);
if (hasValidReading) {
display.printf("%.0f", latestNtu);
display.setTextSize(1);
display.setCursor(54, 22);
display.print("NTU");
display.setTextSize(2);
display.setCursor(82, 15);
display.printf("%d%%", cleanPct);
} else {
display.print("--");
display.setTextSize(1);
display.setCursor(32, 22);
display.print("NTU");
display.setCursor(92, 22);
display.print("--%");
}
// Water cleanliness progress bar (1-100%)
display.drawRect(0, 32, 128, 7, SSD1306_WHITE);
if (hasValidReading) {
const int fillW = (cleanPct * 124) / 100;
if (fillW > 0) {
display.fillRect(2, 34, fillW, 3, SSD1306_WHITE);
}
}
display.setTextSize(1);
display.setCursor(0, 41);
if (!hasValidReading) {
display.print(!strcmp(latestStatusStr, "STABILIZING") ? "Status: STABILIZING" : "Sensor: waiting");
} else {
display.printf("Status: %s", latestStatusStr);
}
// Sensor output voltage (before the divider), for checking and calibration.
const float shownVolts = std::isfinite(latestFilteredSensorV) ? latestFilteredSensorV : latestSensorV;
// Hold the shown value until it moves by at least 0.01 V, to stop flicker.
static float heldVolts = NAN;
if (!std::isfinite(shownVolts) || !std::isfinite(heldVolts) || fabsf(shownVolts - heldVolts) >= 0.01f) {
heldVolts = shownVolts;
}
display.setCursor(0, 49);
if (std::isfinite(heldVolts)) {
display.printf("Voltage: %.2f V", heldVolts);
} else {
display.print("Voltage: -- V");
}
const char* cycleLabel = localCycleActive ? "ACTIVE" :
(localCycleState == "completed" ? "DONE" :
localCycleState == "cancelled" ? "CANCEL" : "IDLE");
display.setCursor(0, 57);
display.printf("Cycle: %s", cycleLabel);
if (appConnected) {
display.setCursor(82, 57);
display.print("LINK:OK");
}
display.display();
}
// ===================== HELPERS =====================
bool isHexField(const String& value, size_t expectedLength) {
if (value.length() != expectedLength) return false;
for (size_t i = 0; i < value.length(); i++) {
const char character = value[i];
if (!((character >= '0' && character <= '9') ||
(character >= 'a' && character <= 'f') ||
(character >= 'A' && character <= 'F'))) {
return false;
}
}
return true;
}
bool isUuidV4(const String& value) {
if (value.length() != 36) return false;
for (size_t i = 0; i < value.length(); i++) {
if (i == 8 || i == 13 || i == 18 || i == 23) {
if (value[i] != '-') return false;
continue;
}
const char c = value[i];
if (!isxdigit(static_cast(c))) return false;
}
return value[14] == '4' && (value[19] == '8' || value[19] == '9' ||
value[19] == 'a' || value[19] == 'A' || value[19] == 'b' ||
value[19] == 'B');
}
