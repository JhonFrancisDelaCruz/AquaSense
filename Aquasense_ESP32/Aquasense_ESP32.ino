// AquaSense - ESP32-S3 analog turbidity monitor (offline only: Access Point + BLE)

#include <WiFi.h>
#include <WebServer.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <ctype.h>
#include <Preferences.h>
#include <BLE.h>
#include <esp_timer.h>
#include <esp_system.h>
#include <psa/crypto.h>
#include <sys/time.h>
#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>
#include <freertos/task.h>

#include "config.h"
#include "sensor_voltage.h"
#include "ntu_conversion.h"
#include "secrets.h"
#include "admin_auth_policy.h"

#ifndef AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX
#define AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX "749a4b52adc86370a8b748b7fd55d08950c650e295dc80c35555004f7dba533bf8f9d9074ed855b4b31e40e5c1cd83840b26627545036e861160e006e561bdfe"
#endif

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
const int TRIM_COUNT = TURBIDITY_TRIM_COUNT;

// ---- Timing ----
const unsigned long OLED_PERIOD_MS     = 500;
const unsigned long BLE_ADV_RESTART_DELAY_MS = 250;
const unsigned long BLE_HEARTBEAT_INTERVAL_MS = 10000UL;

// ===================== STATE =====================

Adafruit_SSD1306 display(128, 64, &Wire, -1);
Preferences prefs;
Preferences adminAuthPrefs;
String provisionedDeviceId = AQUASENSE_DEVICE_ID;
String provisionedDeviceSecret = AQUASENSE_DEVICE_SECRET;
float rgbMuddyNtuThreshold = TURBIDITY_WARNING_MAX_NTU;
float rgbClearNtuThreshold = TURBIDITY_GOOD_MAX_NTU;
SemaphoreHandle_t bleInputMutex = nullptr;
WebServer offlineHttpServer(80);
bool offlineHttpServerReady = false;
unsigned long lastAppHttpRequestMs = 0;
// BLE characteristics
BLECharacteristic bleStatus;
BLECharacteristic bleTurbidity;
BLECharacteristic bleCycle;
BLECharacteristic bleMode;
BLECharacteristic bleAdminChallenge;
BLECharacteristic bleAdminAuth;
BLECharacteristic bleDeviceId;

struct AdminCertificate {
  bool valid = false;
  uint8_t userId[16] = {};
  uint8_t publicKeyXY[64] = {};
  uint64_t notBefore = 0;
  uint64_t expiresAt = 0;
};

struct BleAdminPeerState {
  bool active = false;
  uint16_t connectionHandle = 0;
  bool challengeValid = false;
  bool challengeTrustSyncAccepted = false;
  String challengeHex;
  unsigned long challengeStartedMs = 0;
  bool adminSession = false;
  uint64_t adminSessionStartedUs = 0;
  AdminCertificate sessionCertificate;
  bool cycleAuthorizationValid = false;
  String cycleCommandHash;
  String cycleAuthorizationPacket;
  uint64_t cycleAuthorizationStartedUs = 0;
  AdminCertificate cycleCertificate;
  bool authPacketReceiving = false;
  uint8_t authPacketExpectedIndex = 0;
  uint8_t authPacketChunkCount = 0;
  unsigned long authPacketStartedMs = 0;
  String authPacketBuffer;
  String authResult = "ADMIN_FAIL|AUTH";
};

static const size_t BLE_ADMIN_PEER_CAPACITY = 4;
static const unsigned long BLE_ADMIN_CHALLENGE_TTL_MS = 30000UL;
static const unsigned long BLE_ADMIN_SESSION_TTL_MS = 600000UL;
static const unsigned long BLE_ADMIN_CYCLE_TTL_MS = 10000UL;
static const unsigned long BLE_ADMIN_PACKET_TTL_MS = 20000UL;
static const uint64_t BLE_ADMIN_OFFLINE_LEASE_SECONDS = 12ULL * 60ULL * 60ULL;
static const uint64_t BLE_ADMIN_CERT_MAX_LIFETIME_SECONDS = 24ULL * 60ULL * 60ULL;
static const size_t BLE_ADMIN_PACKET_MAX_BYTES = 4096;
BleAdminPeerState bleAdminPeers[BLE_ADMIN_PEER_CAPACITY];
aquasense_admin_auth::Policy currentAdminPolicy = {};
aquasense_admin_auth::Policy persistedAdminPolicy = {};
bool persistedAdminPolicyValid = false;
uint64_t persistedAdminPolicyVersion = 0;
uint64_t persistedTrustedTimeFloor = 0;
bool adminAuthStorageReady = false;
bool trustedAdminTimeValid = false;
uint64_t trustedAdminTimeAnchorEpoch = 0;
uint64_t trustedAdminTimeAnchorMicros = 0;
uint64_t trustedAdminLeaseExpiresAt = 0;
volatile uint32_t blePairingPasskey = 0;
volatile unsigned long blePairingPasskeyUntilMs = 0;

// BLE readiness
bool bleStatusReady = false;
bool bleTurbidityReady = false;
bool bleCycleReady = false;
bool bleModeReady = false;
bool bleDeviceIdReady = false;

// BLE connection state
volatile bool bleClientConnected = false;
volatile bool bleAdvertisingRestartNeeded = false;
volatile unsigned long bleDisconnectMs = 0;
volatile bool bleStatePushRequested = false;
volatile bool bleStatusQueryRequested = false;
volatile bool bleModePushRequested = false;
String pendingBleStatusMessage = "";
bool bleStatusMsgRequested = false;
volatile unsigned long bleConnectPushMs = 0;
unsigned long lastBleTurbidityNotifyMs = 0;
String provisioningSerialBuffer = "";
unsigned long lastBleHeartbeatMs = 0;

// BLE time synchronization
volatile unsigned long pendingTimeEpoch = 0;
volatile bool timeSyncFromBleRequested = false;

// Filtration cycle commands
String pendingCycleCommand;
String pendingCycleAuthorization;
bool cycleCommandRequested = false;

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
void startBleProvisioning();
void serviceBleTimeSync();
void serviceBleAdvertising();
void serviceBleTurbidity();
void serviceCycleCommand();
void loadLocalCycleState();
void saveLocalCycleState();
void loadAdminAuthorizationState();
void notifyBleStatus(const String& message);
void notifyBleTurbidity();
void notifyBleCycleState(const String& opId = "");
void notifyBleMode();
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
              if (bleDeviceIdReady) {
                bleDeviceId.setValue(provisionedDeviceId);
              }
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
  Serial.println("\n=== Aquasense ESP32-S3 starting ===");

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
  if (adminAuthPrefs.begin("admin_auth", false)) {
    adminAuthStorageReady = true;
    loadAdminAuthorizationState();
  } else {
    Serial.println("[BLE AUTH] Could not open Admin authorization storage");
  }

  bleInputMutex = xSemaphoreCreateMutex();
  if (!bleInputMutex) Serial.println("[BLE] Input mutex creation failed");
  startBleProvisioning();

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

  Serial.printf("[INFO] Analog sensor input on GPIO%d; ADC is used internally for voltage acquisition only.\n", SENSOR_PIN);
  Serial.println("[INFO] NTU estimates are reported; validate the conversion curve with known-NTU reference solutions.");
  startOfflineAccessPoint();
  Serial.println("[WIFI] Offline mode: Access Point only, no router or internet needed.");
}

void loop() {
  handleProvisioningSerial();
  readTurbiditySensor();
  handleOfflineHttpRequests();
  serviceBleAdvertising();
  serviceBleTimeSync();
  serviceCycleCommand();
  serviceBleTurbidity();
  updateOLED();
  updateRgbStatus();
  delay(1);
}

// ===================== WI-FI & BLE (CORE 4.0) =====================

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
    sendOfflineJson(200, "{\"success\":true}");
  });

  offlineHttpServer.on("/api/v1/status", HTTP_GET, []() {
    const bool sensorReady = latestValid && std::isfinite(latestNtu);
    String body = "{\"connected\":true,\"sensor_connected\":";
    body += sensorReady ? "true" : "false";
    body += ",\"wifi_ap\":true,\"internet\":false}";
    sendOfflineJson(200, body);
  });

  offlineHttpServer.on("/api/v1/readings/current", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\",";
    body += "\"valid\":" + String(latestValid ? "true" : "false");
    const bool hasNtuEstimate = latestValid && std::isfinite(latestNtu) &&
      latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
    const bool hasNtu = hasNtuEstimate;
    const bool hasClarity = hasNtu && std::isfinite(latestClarityPercentage);

    body += ",\"ntu_value\":";
    body += hasNtu ? String(latestNtu, 2) : "null";

    body += ",\"clarity_percentage\":";
    body += hasClarity ? String(latestClarityPercentage, 1) : "null";

    body += ",\"water_status\":\"" + String(latestStatusStr) + "\"";
    body += ",\"data_source\":\"physical_sensor\"";
    body += ",\"created_at_epoch\":" + String(isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL);
    body += "}";
    sendOfflineJson(latestValid && std::isfinite(latestNtu) ? 200 : 503, body);
  });

  offlineHttpServer.on("/api/v1/device", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\"";
    body += ",\"name\":\"AquaSense-ESP32\",\"firmware\":\"esp32-s3\"";
    body += ",\"ap_ssid\":\"" + String(AQUASENSE_AP_SSID) + "\"";
    body += ",\"ap_ip\":\"" + WiFi.softAPIP().toString() + "\"}";
    sendOfflineJson(200, body);
  });

  offlineHttpServer.on("/api/v1/cycles", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\",\"active\":";
    body += localCycleActive ? "true" : "false";
    body += ",\"cycle_number\":" + String(localCycleNumber);
    body += ",\"status\":\"" + localCycleState + "\"";
    body += ",\"initial_ntu\":" + (std::isfinite(localCycleInitialNtu) ? String(localCycleInitialNtu, 2) : "null");
    body += ",\"final_ntu\":" + (std::isfinite(localCycleFinalNtu) ? String(localCycleFinalNtu, 2) : "null");
    body += ",\"started_at_epoch\":" + String(localCycleStartedEpoch);
    body += ",\"completed_at_epoch\":" + String(localCycleEndedEpoch);
    body += ",\"start_operation_id\":\"" + localCycleLastStartOpId + "\"";
    body += ",\"end_operation_id\":\"" + localCycleLastEndOpId + "\"}";
    sendOfflineJson(200, body);
  });

  // Local cycle actions are accepted only over the password-protected ESP32 AP.
  // The app still enforces signed-in Owner access before sending these commands.
  offlineHttpServer.on("/api/v1/cycles/action", HTTP_POST, []() {
    String action = offlineHttpServer.arg("action");
    String operationId = offlineHttpServer.arg("operation_id");
    action.trim();
    operationId.trim();
    if (!isUuidV4(operationId) ||
        (action != "start" && action != "complete" && action != "cancel")) {
      sendOfflineJson(400, "{\"error\":\"invalid_cycle_command\"}");
      return;
    }

    if (action == "start") {
      if (operationId == localCycleLastStartOpId) {
        sendOfflineJson(200, "{\"success\":true,\"operation_id\":\"" + operationId + "\",\"status\":\"" + localCycleState + "\"}");
        return;
      }
      if (localCycleActive) {
        sendOfflineJson(409, "{\"error\":\"cycle_already_active\"}");
        return;
      }
      localCycleNumber++;
      localCycleActive = true;
      localCycleState = "in_progress";
      localCycleStartedEpoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
      localCycleEndedEpoch = 0;
      localCycleInitialNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
      localCycleFinalNtu = NAN;
      localCycleLastStartOpId = operationId;
      localCycleLastEndOpId = "";
    } else {
      const String expectedState = action == "complete" ? "completed" : "cancelled";
      if (operationId == localCycleLastEndOpId && localCycleState == expectedState) {
        sendOfflineJson(200, "{\"success\":true,\"operation_id\":\"" + operationId + "\",\"status\":\"" + localCycleState + "\"}");
        return;
      }
      if (!localCycleActive) {
        sendOfflineJson(409, "{\"error\":\"no_active_cycle\"}");
        return;
      }
      localCycleActive = false;
      localCycleState = expectedState;
      localCycleEndedEpoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
      localCycleFinalNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
      localCycleLastEndOpId = operationId;
    }

    saveLocalCycleState();
    String response = "{\"success\":true,\"device_id\":\"" + provisionedDeviceId + "\",";
    response += "\"operation_id\":\"" + operationId + "\",\"active\":";
    response += localCycleActive ? "true" : "false";
    response += ",\"cycle_number\":" + String(localCycleNumber);
    response += ",\"status\":\"" + localCycleState + "\"}";
    sendOfflineJson(200, response);
  });

  offlineHttpServer.onNotFound([]() {
    sendOfflineJson(404, "{\"error\":\"not_found\"}");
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

void setBleCharacteristicText(BLECharacteristic& chr, const String& value) {
  chr.setValue(reinterpret_cast<const uint8_t*>(value.c_str()), value.length());
}

void notifyBleStatus(const String& message) {
  if (!bleStatusReady) return;
  setBleCharacteristicText(bleStatus, message);
  if (bleClientConnected) {
    bleStatus.notify();
    Serial.printf("[BLE] Status notification sent: %s\n", message.c_str());
  }
}

const char* turbidityBleStatusCode() {
  if (!latestValid) {
    if (!strcmp(invalidWhy, "Check sensor")) return "C";
    if (!strcmp(invalidWhy, "Unstable")) return "X";
    return "S";
  }
  if (!strcmp(latestStatusStr, "Good")) return "G";
  if (!strcmp(latestStatusStr, "Warning")) return "W";
  if (!strcmp(latestStatusStr, "Poor")) return "P";
  return "U";
}

void notifyBleTurbidity() {
  if (!bleTurbidityReady) return;
  const unsigned long epoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
  const bool hasNtu = latestValid && std::isfinite(latestNtu)
    && latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
  const float turbidityNtu = hasNtu ? latestNtu : -1.0f;
  char ntuText[24];
  if (hasNtu) {
    snprintf(ntuText, sizeof(ntuText), "%.2f", turbidityNtu);
  } else {
    snprintf(ntuText, sizeof(ntuText), "null");
  }
  char payload[128];
  const int payloadLength = snprintf(
    payload,
    sizeof(payload),
    "T4|%s|%u|%lu||0|%s",
    turbidityBleStatusCode(),
    hasNtu ? 1U : 0U,
    epoch,
    ntuText);
  if (payloadLength < 0 || static_cast<size_t>(payloadLength) >= sizeof(payload)) return;
  bleTurbidity.setValue(
    reinterpret_cast<const uint8_t*>(payload),
    static_cast<size_t>(payloadLength));
  if (bleClientConnected) {
    bleTurbidity.notify();
    Serial.printf("[BLE] Turbidity notification sent: %s\n", payload);
  }
}

void notifyBleCycleState(const String& opId) {
  if (!bleCycleReady) return;
  const String& stateOpId = opId.length() ? opId
    : (localCycleActive ? localCycleLastStartOpId : localCycleLastEndOpId);
  char payload[160];
  const int payloadLength = snprintf(
    payload,
    sizeof(payload),
    "C|%s|%lu|%.2f|%.2f|%lu|%lu|%s|%s",
    localCycleState.c_str(),
    static_cast<unsigned long>(localCycleNumber),
    std::isfinite(localCycleInitialNtu) ? localCycleInitialNtu : -1.0f,
    std::isfinite(localCycleFinalNtu) ? localCycleFinalNtu : -1.0f,
    localCycleStartedEpoch,
    localCycleEndedEpoch,
    stateOpId.c_str(),
    localCycleMode.c_str());
  if (payloadLength < 0 || static_cast<size_t>(payloadLength) >= sizeof(payload)) return;
  bleCycle.setValue(
    reinterpret_cast<const uint8_t*>(payload),
    static_cast<size_t>(payloadLength));
  if (bleClientConnected) {
    bleCycle.notify();
  }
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

void notifyBleMode() {
  if (!bleModeReady) return;
  setBleCharacteristicText(bleMode, "M|A");
  if (bleClientConnected) {
    bleMode.notify();
  }
}

BleAdminPeerState* findBleAdminPeer(uint16_t connectionHandle, bool create) {
  for (size_t i = 0; i < BLE_ADMIN_PEER_CAPACITY; i++) {
    if (bleAdminPeers[i].active && bleAdminPeers[i].connectionHandle == connectionHandle) {
      return &bleAdminPeers[i];
    }
  }
  if (!create) return nullptr;
  for (size_t i = 0; i < BLE_ADMIN_PEER_CAPACITY; i++) {
    if (!bleAdminPeers[i].active) {
      bleAdminPeers[i] = BleAdminPeerState{};
      bleAdminPeers[i].active = true;
      bleAdminPeers[i].connectionHandle = connectionHandle;
      return &bleAdminPeers[i];
    }
  }
  return nullptr;
}

bool validAdminConnection(const BLEConnInfo& conn) {
  return conn.isEncrypted() && conn.isAuthenticated();
}

void clearPeerAdminAuthorization(BleAdminPeerState& peer) {
  peer.adminSession = false;
  peer.sessionCertificate = AdminCertificate{};
  peer.cycleAuthorizationValid = false;
  peer.cycleCommandHash = "";
  peer.cycleAuthorizationPacket = "";
  peer.cycleCertificate = AdminCertificate{};
}

void clearAllAdminAuthorizationsLocked() {
  for (size_t i = 0; i < BLE_ADMIN_PEER_CAPACITY; i++) {
    clearPeerAdminAuthorization(bleAdminPeers[i]);
  }
}

bool trustedAdminNowLocked(uint64_t& trustedNow) {
  if (!trustedAdminTimeValid) return false;
  const uint64_t nowMicros = static_cast<uint64_t>(esp_timer_get_time());
  if (!aquasense_admin_auth::deriveTrustedNow(
        trustedAdminTimeValid,
        trustedAdminTimeAnchorEpoch,
        trustedAdminTimeAnchorMicros,
        nowMicros,
        trustedAdminLeaseExpiresAt,
        trustedNow)) {
    trustedAdminTimeValid = false;
    clearAllAdminAuthorizationsLocked();
    return false;
  }
  return true;
}

const char* certificateFailureAtTime(const AdminCertificate& certificate, uint64_t trustedNow) {
  if (!certificate.valid) return "ADMIN_FAIL|CERT";
  if (!aquasense_admin_auth::certificateMatchesPolicy(
        certificate.valid,
        certificate.userId,
        certificate.publicKeyXY,
        currentAdminPolicy)) {
    return "ADMIN_FAIL|REVOKED";
  }
  if (trustedNow < certificate.notBefore) return "ADMIN_FAIL|CERT_NOT_YET_VALID";
  if (trustedNow >= certificate.expiresAt) return "ADMIN_FAIL|CERT_EXPIRED";
  return nullptr;
}

bool certificateCurrentAtTime(const AdminCertificate& certificate, uint64_t trustedNow) {
  return certificateFailureAtTime(certificate, trustedNow) == nullptr;
}

bool hasAdminSession(const BLEConnInfo& conn) {
  if (!validAdminConnection(conn) || !bleInputMutex) return false;
  bool authorized = false;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
  uint64_t trustedNow = 0;
  const uint64_t nowMicros = static_cast<uint64_t>(esp_timer_get_time());
  const bool trustedTimeAvailable = trustedAdminNowLocked(trustedNow);
  if (peer && peer->adminSession && trustedTimeAvailable &&
      nowMicros >= peer->adminSessionStartedUs &&
      nowMicros - peer->adminSessionStartedUs < BLE_ADMIN_SESSION_TTL_MS * 1000ULL &&
      certificateCurrentAtTime(peer->sessionCertificate, trustedNow)) {
    authorized = true;
  } else if (peer) {
    clearPeerAdminAuthorization(*peer);
  }
  xSemaphoreGive(bleInputMutex);
  return authorized;
}

bool decodeHex(const String& hex, uint8_t* output, size_t outputLength) {
  if (hex.length() != outputLength * 2) return false;
  for (size_t i = 0; i < outputLength; i++) {
    const char high = hex[i * 2];
    const char low = hex[i * 2 + 1];
    const int highValue = high >= '0' && high <= '9' ? high - '0'
      : high >= 'a' && high <= 'f' ? high - 'a' + 10
      : high >= 'A' && high <= 'F' ? high - 'A' + 10 : -1;
    const int lowValue = low >= '0' && low <= '9' ? low - '0'
      : low >= 'a' && low <= 'f' ? low - 'a' + 10
      : low >= 'A' && low <= 'F' ? low - 'A' + 10 : -1;
    if (highValue < 0 || lowValue < 0) return false;
    output[i] = static_cast<uint8_t>((highValue << 4) | lowValue);
  }
  return true;
}

String encodeHex(const uint8_t* bytes, size_t length) {
  static const char digits[] = "0123456789abcdef";
  String result;
  result.reserve(length * 2);
  for (size_t i = 0; i < length; i++) {
    result += digits[bytes[i] >> 4];
    result += digits[bytes[i] & 0x0f];
  }
  return result;
}

bool decodeBase64Url(const String& encoded, uint8_t* output, size_t capacity, size_t& outputLength) {
  outputLength = 0;
  uint32_t accumulator = 0;
  uint8_t bits = 0;
  for (size_t i = 0; i < encoded.length(); i++) {
    const char value = encoded[i];
    int digit = value >= 'A' && value <= 'Z' ? value - 'A'
      : value >= 'a' && value <= 'z' ? value - 'a' + 26
      : value >= '0' && value <= '9' ? value - '0' + 52
      : value == '-' ? 62 : value == '_' ? 63 : -1;
    if (digit < 0) return false;
    accumulator = (accumulator << 6) | static_cast<uint32_t>(digit);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (outputLength >= capacity) return false;
      output[outputLength++] = static_cast<uint8_t>((accumulator >> bits) & 0xff);
    }
  }
  return bits < 6 && (bits == 0 || (accumulator & ((1U << bits) - 1U)) == 0);
}

bool uuidToBytes(const char* uuid, uint8_t output[16]) {
  String compact;
  for (size_t i = 0; uuid[i] != '\0'; i++) {
    if (uuid[i] != '-') compact += uuid[i];
  }
  return compact.length() == 32 && decodeHex(compact, output, 16);
}

String uuidFromBytes(const uint8_t uuid[16]) {
  const String compact = encodeHex(uuid, 16);
  return compact.substring(0, 8) + "-" + compact.substring(8, 12) + "-" +
    compact.substring(12, 16) + "-" + compact.substring(16, 20) + "-" +
    compact.substring(20, 32);
}

uint64_t uint64FromBigEndian(const uint8_t bytes[8]) {
  uint64_t value = 0;
  for (size_t i = 0; i < 8; i++) value = (value << 8) | bytes[i];
  return value;
}

bool parseUint64Decimal(const String& text, uint64_t& value) {
  if (text.isEmpty() || text.length() > 19 ||
      (text.length() > 1 && text[0] == '0')) return false;
  value = 0;
  for (size_t i = 0; i < text.length(); i++) {
    if (text[i] < '0' || text[i] > '9') return false;
    const uint8_t digit = static_cast<uint8_t>(text[i] - '0');
    if (value > (UINT64_MAX - digit) / 10ULL) return false;
    value = value * 10ULL + digit;
  }
  return true;
}

bool verifyP256Signature(
  const uint8_t publicKeyXY[64],
  const uint8_t* message,
  size_t messageLength,
  const uint8_t signature[64]
) {
  uint8_t uncompressedPublicKey[65];
  uncompressedPublicKey[0] = 0x04;
  memcpy(uncompressedPublicKey + 1, publicKeyXY, 64);

  psa_key_attributes_t attributes = PSA_KEY_ATTRIBUTES_INIT;
  psa_set_key_type(&attributes, PSA_KEY_TYPE_ECC_PUBLIC_KEY(PSA_ECC_FAMILY_SECP_R1));
  psa_set_key_bits(&attributes, 256);
  psa_set_key_usage_flags(&attributes, PSA_KEY_USAGE_VERIFY_MESSAGE);
  psa_set_key_algorithm(&attributes, PSA_ALG_ECDSA(PSA_ALG_SHA_256));

  psa_key_id_t keyId = 0;
  const psa_status_t importStatus = psa_import_key(
    &attributes,
    uncompressedPublicKey,
    sizeof(uncompressedPublicKey),
    &keyId
  );
  psa_reset_key_attributes(&attributes);
  if (importStatus != PSA_SUCCESS) return false;

  const psa_status_t verifyStatus = psa_verify_message(
    keyId,
    PSA_ALG_ECDSA(PSA_ALG_SHA_256),
    message,
    messageLength,
    signature,
    64
  );
  psa_destroy_key(keyId);
  return verifyStatus == PSA_SUCCESS;
}

bool verifyAdminCertificate(const String& certificate, AdminCertificate& result) {
  uint8_t decoded[184];
  size_t decodedLength = 0;
  if (!decodeBase64Url(certificate, decoded, sizeof(decoded), decodedLength) ||
      decodedLength != sizeof(decoded) ||
      memcmp(decoded, "AQASADM2", 8) != 0) {
    return false;
  }

  uint8_t expectedDeviceId[16];
  if (!uuidToBytes(provisionedDeviceId.c_str(), expectedDeviceId) ||
      memcmp(decoded + 8, expectedDeviceId, sizeof(expectedDeviceId)) != 0) {
    return false;
  }
  memcpy(result.userId, decoded + 24, sizeof(result.userId));
  memcpy(result.publicKeyXY, decoded + 40, sizeof(result.publicKeyXY));
  result.notBefore = uint64FromBigEndian(decoded + 104);
  result.expiresAt = uint64FromBigEndian(decoded + 112);
  if (!result.notBefore || result.expiresAt <= result.notBefore ||
      result.expiresAt - result.notBefore > BLE_ADMIN_CERT_MAX_LIFETIME_SECONDS) {
    return false;
  }

  uint8_t serverPublicKeyXY[64];
  if (!decodeHex(AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX, serverPublicKeyXY, sizeof(serverPublicKeyXY))) {
    return false;
  }
  if (!verifyP256Signature(serverPublicKeyXY, decoded, 120, decoded + 120)) return false;
  result.valid = true;
  return true;
}

bool splitAuthorizationPacket(const String& packet, String* fields, size_t fieldCount) {
  size_t start = 0;
  for (size_t i = 0; i < fieldCount; i++) {
    const int separator = packet.indexOf('|', start);
    if (i + 1 == fieldCount) {
      if (separator >= 0) return false;
      fields[i] = packet.substring(start);
      return true;
    }
    if (separator < 0) return false;
    fields[i] = packet.substring(start, separator);
    start = static_cast<size_t>(separator + 1);
  }
  return false;
}

bool bytesAreZero(const uint8_t* bytes, size_t length) {
  for (size_t i = 0; i < length; i++) {
    if (bytes[i] != 0) return false;
  }
  return true;
}

String uint64ToDecimal(uint64_t value) {
  char buffer[21];
  snprintf(buffer, sizeof(buffer), "%llu", static_cast<unsigned long long>(value));
  return String(buffer);
}

String trustedTimeMessage(const String& nonce, uint64_t issuedAt) {
  String normalizedNonce = nonce;
  normalizedNonce.toLowerCase();
  return "AQUASENSE-ADMIN-TIME-V1|" + provisionedDeviceId +
    "|" + normalizedNonce + "|" + uint64ToDecimal(issuedAt);
}

String adminPolicyMessage(
  const String& nonce,
  const String& version,
  const String& adminUserId,
  const String& publicKeyHex
) {
  String normalizedNonce = nonce;
  String normalizedUserId = adminUserId;
  String normalizedPublicKeyHex = publicKeyHex;
  normalizedNonce.toLowerCase();
  normalizedUserId.toLowerCase();
  normalizedPublicKeyHex.toLowerCase();
  return "AQUASENSE-ADMIN-POLICY-V1|" + provisionedDeviceId +
    "|" + normalizedNonce + "|" + version + "|" + normalizedUserId +
    "|" + normalizedPublicKeyHex;
}

String adminPolicyMessageV2(
  const String& nonce,
  const String& version,
  const String& entries
) {
  String normalizedNonce = nonce;
  String normalizedEntries = entries;
  normalizedNonce.toLowerCase();
  normalizedEntries.toLowerCase();
  return "AQUASENSE-ADMIN-POLICY-V2|" + provisionedDeviceId +
    "|" + normalizedNonce + "|" + version + "|" + normalizedEntries;
}

bool parseAdminPolicyEntries(const String& entries, aquasense_admin_auth::Policy& policy) {
  policy.count = 0;
  if (entries.isEmpty()) return true;

  int start = 0;
  String previousUserId;
  while (start < entries.length()) {
    const int separator = entries.indexOf(':', start);
    if (separator <= start) return false;
    const int end = entries.indexOf(',', separator + 1);
    const int entryEnd = end < 0 ? entries.length() : end;
    const String userId = entries.substring(start, separator);
    const String keyHex = entries.substring(separator + 1, entryEnd);
    if (userId.length() != 36 || keyHex.length() != 128 ||
        policy.count >= aquasense_admin_auth::MAX_ADMIN_KEYS ||
        (!previousUserId.isEmpty() && previousUserId >= userId)) {
      return false;
    }

    aquasense_admin_auth::AdminKey& admin = policy.admins[policy.count];
    if (!uuidToBytes(userId.c_str(), admin.userId) ||
        !decodeHex(keyHex, admin.publicKeyXY, sizeof(admin.publicKeyXY))) {
      return false;
    }
    previousUserId = userId;
    policy.count++;
    if (end < 0) break;
    start = end + 1;
    if (start >= entries.length()) return false;
  }
  return policy.count >= 2;
}

bool verifyServerSignature(const String& message, const String& signatureHex) {
  uint8_t signature[64];
  uint8_t serverPublicKeyXY[64];
  return decodeHex(signatureHex, signature, sizeof(signature)) &&
    decodeHex(AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX, serverPublicKeyXY, sizeof(serverPublicKeyXY)) &&
    verifyP256Signature(
      serverPublicKeyXY,
      reinterpret_cast<const uint8_t*>(message.c_str()),
      message.length(),
      signature);
}

void loadAdminAuthorizationState() {
  trustedAdminTimeValid = false;
  if (!adminAuthStorageReady) return;
  if (psa_crypto_init() != PSA_SUCCESS) {
    Serial.println("[BLE AUTH] PSA unavailable; stored Admin policy cannot be verified");
    return;
  }

  const String savedState = adminAuthPrefs.getString("state", "");
  if (savedState.isEmpty()) return;

  String fields[7];
  if (!splitAuthorizationPacket(savedState, fields, 7)) {
    Serial.println("[BLE AUTH] Stored Admin policy is invalid; online refresh required");
    return;
  }

  const bool version2 = fields[0] == "V2";
  const size_t versionIndex = version2 ? 1 : 0;
  const size_t policyIndex = version2 ? 2 : 1;
  const size_t nonceIndex = 3;
  const size_t signatureIndex = 4;
  const size_t issuedAtIndex = 5;
  const size_t timeSignatureIndex = 6;
  uint64_t version = 0;
  uint64_t issuedAt = 0;
  if (!parseUint64Decimal(fields[versionIndex], version)) {
    Serial.println("[BLE AUTH] Stored Admin policy version is invalid; online refresh required");
    return;
  }

  aquasense_admin_auth::Policy restored = {};
  restored.valid = true;
  restored.version = version;
  String userId;
  String publicKeyHex;
  if (version2) {
    if (!parseAdminPolicyEntries(fields[policyIndex], restored)) {
      Serial.println("[BLE AUTH] Stored multi-Admin policy is invalid; online refresh required");
      return;
    }
  } else {
    uint8_t userIdBytes[16];
    uint8_t publicKeyXY[64];
    userId = fields[policyIndex];
    publicKeyHex = fields[2];
    userId.toLowerCase();
    publicKeyHex.toLowerCase();
    if (!uuidToBytes(userId.c_str(), userIdBytes) ||
        !decodeHex(publicKeyHex, publicKeyXY, sizeof(publicKeyXY))) {
      Serial.println("[BLE AUTH] Stored Admin identity is invalid; online refresh required");
      return;
    }
    const bool noUser = bytesAreZero(userIdBytes, sizeof(userIdBytes));
    const bool noKey = bytesAreZero(publicKeyXY, sizeof(publicKeyXY));
    if (noUser != noKey) {
      Serial.println("[BLE AUTH] Stored Admin policy fields are inconsistent");
      return;
    }
    if (!noUser) {
      restored.count = 1;
      memcpy(restored.admins[0].userId, userIdBytes, sizeof(userIdBytes));
      memcpy(restored.admins[0].publicKeyXY, publicKeyXY, sizeof(publicKeyXY));
    }
  }

  String nonce = fields[nonceIndex];
  nonce.toLowerCase();
  uint8_t nonceBytes[16];
  if (!version || nonce.length() != 32 || !decodeHex(nonce, nonceBytes, sizeof(nonceBytes)) ||
      !parseUint64Decimal(fields[issuedAtIndex], issuedAt) ||
      !issuedAt || fields[signatureIndex].length() != 128 ||
      fields[timeSignatureIndex].length() != 128 ||
      !verifyServerSignature(
        version2
          ? adminPolicyMessageV2(nonce, fields[versionIndex], fields[policyIndex])
          : adminPolicyMessage(nonce, fields[versionIndex], userId, publicKeyHex),
        fields[signatureIndex]) ||
      !verifyServerSignature(trustedTimeMessage(nonce, issuedAt), fields[timeSignatureIndex])) {
    Serial.println("[BLE AUTH] Stored Admin policy signature failed; online refresh required");
    return;
  }

  persistedAdminPolicy = restored;
  currentAdminPolicy = restored;
  persistedAdminPolicyValid = true;
  persistedAdminPolicyVersion = version;
  persistedTrustedTimeFloor = issuedAt;
  Serial.printf("[BLE AUTH] Loaded signed Admin policy version %llu; trusted time will require online refresh\n",
                static_cast<unsigned long long>(version));
}

bool processTrustedAuthorizationUpdate(
  const String& packet,
  const BLEConnInfo& conn,
  String& result
) {
  if (!validAdminConnection(conn)) {
    result = "ADMIN_FAIL|PAIRING";
    return false;
  }
  const bool version2 = packet.startsWith("TRUST_SYNC_V2|");
  String fields[8];
  if (!splitAuthorizationPacket(packet, fields, version2 ? 7 : 8) ||
      fields[0] != (version2 ? "TRUST_SYNC_V2" : "TRUST_SYNC")) {
    result = "ADMIN_FAIL|FORMAT";
    return false;
  }

  const String nonce = fields[1];
  const String issuedAtText = fields[2];
  const String timeSignature = fields[3];
  const String versionText = fields[4];
  String adminUserId;
  String adminPublicKeyHex;
  const String policyEntries = version2 ? fields[5] : "";
  const String policySignature = version2 ? fields[6] : fields[7];
  uint64_t issuedAt = 0;
  uint64_t version = 0;
  uint8_t nonceBytes[16];
  if (nonce.length() != 32 || !decodeHex(nonce, nonceBytes, sizeof(nonceBytes)) ||
      !parseUint64Decimal(issuedAtText, issuedAt) ||
      !parseUint64Decimal(versionText, version) || !version ||
      timeSignature.length() != 128 || policySignature.length() != 128) {
    result = "ADMIN_FAIL|POLICY";
    return false;
  }
  String normalizedNonce = nonce;
  normalizedNonce.toLowerCase();

  aquasense_admin_auth::Policy candidate = {};
  candidate.valid = true;
  candidate.version = version;
  String policyMessage;
  if (version2) {
    if (!parseAdminPolicyEntries(policyEntries, candidate)) {
      result = "ADMIN_FAIL|POLICY";
      return false;
    }
    policyMessage = adminPolicyMessageV2(normalizedNonce, versionText, policyEntries);
  } else {
    uint8_t userIdBytes[16];
    uint8_t publicKeyXY[64];
    adminUserId = fields[5];
    adminPublicKeyHex = fields[6];
    adminUserId.toLowerCase();
    adminPublicKeyHex.toLowerCase();
    if (!uuidToBytes(adminUserId.c_str(), userIdBytes) ||
        !decodeHex(adminPublicKeyHex, publicKeyXY, sizeof(publicKeyXY))) {
      result = "ADMIN_FAIL|POLICY";
      return false;
    }
    const bool noUser = bytesAreZero(userIdBytes, sizeof(userIdBytes));
    const bool noKey = bytesAreZero(publicKeyXY, sizeof(publicKeyXY));
    if (noUser != noKey) {
      result = "ADMIN_FAIL|POLICY";
      return false;
    }
    if (!noUser) {
      candidate.count = 1;
      memcpy(candidate.admins[0].userId, userIdBytes, sizeof(userIdBytes));
      memcpy(candidate.admins[0].publicKeyXY, publicKeyXY, sizeof(publicKeyXY));
    }
    policyMessage = adminPolicyMessage(normalizedNonce, versionText, adminUserId, adminPublicKeyHex);
  }

  if (!verifyServerSignature(trustedTimeMessage(normalizedNonce, issuedAt), timeSignature) ||
      !verifyServerSignature(policyMessage, policySignature)) {
    result = "ADMIN_FAIL|SIGNATURE";
    return false;
  }

  if (!adminAuthStorageReady || !bleInputMutex) {
    result = "ADMIN_FAIL|STORAGE";
    return false;
  }

  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
  const unsigned long nowMs = millis();
  const bool challengeMatches = peer && peer->challengeValid &&
    peer->challengeHex.equalsIgnoreCase(normalizedNonce) &&
    !peer->challengeTrustSyncAccepted &&
    nowMs >= peer->challengeStartedMs &&
    nowMs - peer->challengeStartedMs < BLE_ADMIN_CHALLENGE_TTL_MS;
  uint64_t currentTrustedNow = 0;
  const bool hadTrustedClock = trustedAdminNowLocked(currentTrustedNow);
  const uint64_t nowMicros = static_cast<uint64_t>(esp_timer_get_time());
  const bool timeDoesNotRollback =
    aquasense_admin_auth::trustedTimeMayAdvance(
      issuedAt,
      persistedTrustedTimeFloor,
      persistedTrustedTimeFloor != 0) &&
    (!hadTrustedClock || (issuedAt <= UINT64_MAX - 60 && issuedAt + 60 >= currentTrustedNow));
  const bool policyDoesNotRollback =
    aquasense_admin_auth::policyVersionAcceptable(
      version,
      candidate,
      persistedAdminPolicyVersion,
      persistedAdminPolicyValid,
      persistedAdminPolicy);
  const uint64_t leaseExpiresAt = issuedAt <= UINT64_MAX - BLE_ADMIN_OFFLINE_LEASE_SECONDS
    ? issuedAt + BLE_ADMIN_OFFLINE_LEASE_SECONDS : 0;
  const uint64_t newAnchorEpoch = hadTrustedClock && currentTrustedNow > issuedAt
    ? currentTrustedNow : issuedAt;

  if (!challengeMatches || !timeDoesNotRollback || !policyDoesNotRollback ||
      !leaseExpiresAt || leaseExpiresAt <= newAnchorEpoch) {
    xSemaphoreGive(bleInputMutex);
    result = "ADMIN_FAIL|POLICY";
    return false;
  }

  const String persistedRecord = version2
    ? "V2|" + versionText + "|" + policyEntries + "|" + normalizedNonce + "|" +
      policySignature + "|" + issuedAtText + "|" + timeSignature
    : versionText + "|" + adminUserId + "|" + adminPublicKeyHex + "|" +
      normalizedNonce + "|" + policySignature + "|" + issuedAtText + "|" + timeSignature;
  adminAuthPrefs.putString("state", persistedRecord);
  if (adminAuthPrefs.getString("state", "") != persistedRecord) {
    xSemaphoreGive(bleInputMutex);
    result = "ADMIN_FAIL|STORAGE";
    return false;
  }

  const bool policyChanged = !persistedAdminPolicyValid ||
    !aquasense_admin_auth::samePolicy(candidate, currentAdminPolicy);
  persistedAdminPolicy = candidate;
  currentAdminPolicy = candidate;
  persistedAdminPolicyValid = true;
  persistedAdminPolicyVersion = version;
  if (issuedAt > persistedTrustedTimeFloor) persistedTrustedTimeFloor = issuedAt;
  trustedAdminTimeAnchorEpoch = newAnchorEpoch;
  trustedAdminTimeAnchorMicros = nowMicros;
  trustedAdminLeaseExpiresAt = leaseExpiresAt;
  trustedAdminTimeValid = true;
  if (policyChanged) {
    for (size_t i = 0; i < BLE_ADMIN_PEER_CAPACITY; i++) {
      BleAdminPeerState& other = bleAdminPeers[i];
      if (other.adminSession &&
          !aquasense_admin_auth::certificateMatchesPolicy(
            other.sessionCertificate.valid,
            other.sessionCertificate.userId,
            other.sessionCertificate.publicKeyXY,
            currentAdminPolicy)) {
        clearPeerAdminAuthorization(other);
      } else if (other.cycleAuthorizationValid &&
          !aquasense_admin_auth::certificateMatchesPolicy(
            other.cycleCertificate.valid,
            other.cycleCertificate.userId,
            other.cycleCertificate.publicKeyXY,
            currentAdminPolicy)) {
        clearPeerAdminAuthorization(other);
      }
    }
  }
  const bool challengeAdvanced = aquasense_admin_auth::advanceChallenge(
    peer->challengeValid,
    peer->challengeTrustSyncAccepted,
    true,
    true,
    nowMs,
    peer->challengeStartedMs,
    BLE_ADMIN_CHALLENGE_TTL_MS);
  xSemaphoreGive(bleInputMutex);
  if (!challengeAdvanced) {
    result = "ADMIN_FAIL|CHALLENGE";
    return false;
  }

  struct timeval trustedTime;
  trustedTime.tv_sec = static_cast<time_t>(issuedAt);
  trustedTime.tv_usec = 0;
  settimeofday(&trustedTime, nullptr);
  result = "ADMIN_OK|TRUST_SYNC";
  return true;
}

bool verifyAdminAuthPacket(const String& packet, const BLEConnInfo& conn, String& result) {
  if (packet.startsWith("TRUST_SYNC|") || packet.startsWith("TRUST_SYNC_V2|")) {
    return processTrustedAuthorizationUpdate(packet, conn, result);
  }
  if (!validAdminConnection(conn)) {
    result = "ADMIN_FAIL|PAIRING";
    return false;
  }
  const bool isCycle = packet.startsWith("CYCLE_AUTH|");
  String fields[5];
  const size_t fieldCount = isCycle ? 5 : 4;
  if (!splitAuthorizationPacket(packet, fields, fieldCount) ||
      fields[0] != (isCycle ? "CYCLE_AUTH" : "SESSION_AUTH")) {
    result = "ADMIN_FAIL|FORMAT";
    return false;
  }

  const String nonce = fields[1];
  const String commandHash = isCycle ? fields[2] : "";
  const String signatureHex = isCycle ? fields[3] : fields[2];
  const String certificate = isCycle ? fields[4] : fields[3];
  uint8_t signature[64];
  AdminCertificate adminCertificate;
  if (!decodeHex(signatureHex, signature, sizeof(signature)) ||
      !verifyAdminCertificate(certificate, adminCertificate)) {
    result = "ADMIN_FAIL|CERT";
    return false;
  }

  uint64_t trustedNow = 0;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  const bool trustedTimeAvailable = trustedAdminNowLocked(trustedNow);
  const char* certificateFailure = trustedTimeAvailable
    ? certificateFailureAtTime(adminCertificate, trustedNow)
    : "ADMIN_FAIL|TIME_REQUIRED";
  if (certificateFailure) {
    BleAdminPeerState* failedPeer = findBleAdminPeer(conn.getHandle(), false);
    if (failedPeer) clearPeerAdminAuthorization(*failedPeer);
  }
  xSemaphoreGive(bleInputMutex);
  if (certificateFailure) {
    result = certificateFailure;
    return false;
  }

  String challenge;
  unsigned long challengeStartedMs = 0;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
  if (peer && peer->challengeValid) {
    challenge = peer->challengeHex;
    challengeStartedMs = peer->challengeStartedMs;
  }
  xSemaphoreGive(bleInputMutex);
  if (challenge.isEmpty() || millis() < challengeStartedMs ||
      millis() - challengeStartedMs >= BLE_ADMIN_CHALLENGE_TTL_MS ||
      !challenge.equalsIgnoreCase(nonce)) {
    result = "ADMIN_FAIL|CHALLENGE";
    return false;
  }

  String normalizedNonce = nonce;
  normalizedNonce.toLowerCase();
  String signedMessage;
  if (isCycle) {
    uint8_t ignoredHash[32];
    if (!decodeHex(commandHash, ignoredHash, sizeof(ignoredHash))) {
      result = "ADMIN_FAIL|COMMAND";
      return false;
    }
    String normalizedCommandHash = commandHash;
    normalizedCommandHash.toLowerCase();
    signedMessage = "AQUASENSE-CYCLE-V1|" + provisionedDeviceId +
      "|" + normalizedNonce + "|" + normalizedCommandHash;
  } else {
    signedMessage = "AQUASENSE-ADMIN-SESSION-V1|" + provisionedDeviceId +
      "|" + normalizedNonce;
  }

  if (!verifyP256Signature(
        adminCertificate.publicKeyXY,
        reinterpret_cast<const uint8_t*>(signedMessage.c_str()),
        signedMessage.length(),
        signature)) {
    result = "ADMIN_FAIL|SIGNATURE";
    return false;
  }

  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  peer = findBleAdminPeer(conn.getHandle(), false);
  trustedNow = 0;
  const bool finalTrustedTimeAvailable = trustedAdminNowLocked(trustedNow);
  certificateFailure = finalTrustedTimeAvailable
    ? certificateFailureAtTime(adminCertificate, trustedNow)
    : "ADMIN_FAIL|TIME_REQUIRED";
  const unsigned long nowMs = millis();
  const bool challengeStillValid = peer && peer->challengeValid &&
    peer->challengeHex.equalsIgnoreCase(nonce) &&
    nowMs >= peer->challengeStartedMs &&
    nowMs - peer->challengeStartedMs < BLE_ADMIN_CHALLENGE_TTL_MS &&
    !certificateFailure;
  if (challengeStillValid &&
      aquasense_admin_auth::advanceChallenge(
        peer->challengeValid,
        peer->challengeTrustSyncAccepted,
        false,
        true,
        nowMs,
        peer->challengeStartedMs,
        BLE_ADMIN_CHALLENGE_TTL_MS)) {
    if (isCycle) {
      peer->cycleAuthorizationValid = true;
      peer->cycleCommandHash = commandHash;
      peer->cycleCommandHash.toLowerCase();
      peer->cycleAuthorizationPacket = packet;
      peer->cycleAuthorizationStartedUs = static_cast<uint64_t>(esp_timer_get_time());
      peer->cycleCertificate = adminCertificate;
      peer->authResult = "ADMIN_OK|CYCLE";
    } else {
      peer->adminSession = true;
      peer->adminSessionStartedUs = static_cast<uint64_t>(esp_timer_get_time());
      peer->sessionCertificate = adminCertificate;
      peer->authResult = "ADMIN_OK|SESSION";
    }
    result = peer->authResult;
  } else {
    if (certificateFailure) {
      if (peer) clearPeerAdminAuthorization(*peer);
      result = certificateFailure;
    } else {
      result = "ADMIN_FAIL|CHALLENGE";
    }
  }
  xSemaphoreGive(bleInputMutex);
  return challengeStillValid && result.startsWith("ADMIN_OK|");
}

bool consumeAuthorizedCycleCommand(
  const BLEConnInfo& conn,
  const String& command,
  String& authorizationPacket
) {
  uint8_t digest[32];
  size_t digestLength = 0;
  if (psa_hash_compute(
        PSA_ALG_SHA_256,
        reinterpret_cast<const uint8_t*>(command.c_str()),
        command.length(),
        digest,
        sizeof(digest),
        &digestLength) != PSA_SUCCESS || digestLength != sizeof(digest)) {
    return false;
  }
  const String commandHash = encodeHex(digest, sizeof(digest));
  bool authorized = false;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
  uint64_t trustedNow = 0;
  const uint64_t nowMicros = static_cast<uint64_t>(esp_timer_get_time());
  const bool trustedTimeAvailable = trustedAdminNowLocked(trustedNow);
  if (peer && peer->cycleAuthorizationValid && trustedTimeAvailable &&
      nowMicros >= peer->cycleAuthorizationStartedUs &&
      nowMicros - peer->cycleAuthorizationStartedUs < BLE_ADMIN_CYCLE_TTL_MS * 1000ULL &&
      peer->cycleCommandHash == commandHash &&
      !peer->cycleAuthorizationPacket.isEmpty() &&
      certificateCurrentAtTime(peer->cycleCertificate, trustedNow) &&
      validAdminConnection(conn)) {
    peer->cycleAuthorizationValid = false;
    peer->cycleCommandHash = "";
    authorizationPacket = peer->cycleAuthorizationPacket;
    peer->cycleAuthorizationPacket = "";
    peer->cycleCertificate = AdminCertificate{};
    authorized = true;
  } else if (peer) {
    peer->cycleAuthorizationValid = false;
    peer->cycleCommandHash = "";
    peer->cycleAuthorizationPacket = "";
    peer->cycleCertificate = AdminCertificate{};
  }
  xSemaphoreGive(bleInputMutex);
  return authorized;
}

void setAdminAuthResult(const BLEConnInfo& conn, const String& result) {
  if (!bleInputMutex) return;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), true);
  if (peer) peer->authResult = result;
  xSemaphoreGive(bleInputMutex);
}

void startBleProvisioning() {
  if (!bleInputMutex) {
    Serial.println("[BLE] Cannot start provisioning without the input mutex");
    return;
  }
  BTStatus bleInit = BLE.begin(AQUASENSE_BLE_NAME);
  if (!bleInit) {
    Serial.printf("[BLE] Initialization failed: %s\n", bleInit.toString());
    return;
  }
  if (psa_crypto_init() != PSA_SUCCESS) {
    Serial.println("[BLE] PSA crypto initialization failed");
    return;
  }

  BLESecurity security = BLE.getSecurity();
  if (!security) {
    Serial.println("[BLE] Security manager unavailable");
    return;
  }
  security.setIOCapability(BLEIOCapability::DisplayOnly);
  security.setRandomPassKey();
  security.regenPassKeyOnConnect(true);
  // Do not persist phone bonds: require a fresh authenticated passkey on each connection.
  security.setAuthenticationMode(false, true, true);
  // Remove bonds created by older firmware so they cannot silently bypass the new passkey flow.
  (void)security.deleteAllBonds();
  Serial.println("[BLE] Old pairing bonds cleared; fresh passkey required for each connection.");
  security.onPassKeyDisplay([](const BLEConnInfo& conn, uint32_t passkey) {
    (void)conn;
    blePairingPasskey = passkey;
    blePairingPasskeyUntilMs = millis() + 120000UL;
  });
  security.onAuthenticationComplete([](const BLEConnInfo& conn, bool success) {
    blePairingPasskeyUntilMs = 0;
    if (success) return;
    if (bleInputMutex) {
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
      if (peer) {
        clearPeerAdminAuthorization(*peer);
        peer->challengeValid = false;
        peer->challengeTrustSyncAccepted = false;
        peer->authPacketReceiving = false;
        peer->authPacketBuffer = "";
      }
      xSemaphoreGive(bleInputMutex);
    }
  });
  security.onAuthorization([](const BLEConnInfo& conn, uint16_t attrHandle, bool isRead) {
    (void)attrHandle;
    return !isRead && hasAdminSession(conn);
  });

  BLEServer server = BLE.createServer();
  if (!server) {
    Serial.println("[BLE] Could not create GATT server");
    return;
  }

  server.onConnect([](BLEServer& s, const BLEConnInfo& conn) {
    (void)s;
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    findBleAdminPeer(conn.getHandle(), true);
    xSemaphoreGive(bleInputMutex);
    bleClientConnected = true;
    bleAdvertisingRestartNeeded = false;
    bleStatePushRequested = true;
    bleConnectPushMs = millis();
    Serial.printf("[BLE] Client connected: %s (MTU %d)\n", conn.getAddress().toString().c_str(), conn.getMTU());
  });

  server.onDisconnect([](BLEServer& s, const BLEConnInfo& conn, uint8_t reason) {
    (void)s;
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
    if (peer) *peer = BleAdminPeerState{};
    xSemaphoreGive(bleInputMutex);
    bleClientConnected = false;
    bleStatePushRequested = false;
    bleStatusQueryRequested = false;
    bleModePushRequested = false;
    bleAdvertisingRestartNeeded = true;
    bleDisconnectMs = millis();
    Serial.printf("[BLE] Client disconnected (reason 0x%02X)\n", reason);
  });

  BLEService service = server.createService(AQUASENSE_BLE_SERVICE);
  if (!service) {
    Serial.println("[BLE] Could not create GATT service");
    return;
  }

  // Router Wi-Fi setup is unused offline; these stay so the app can still find them.
  service.createCharacteristic(
    AQUASENSE_BLE_SSID_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteAuthenticated | BLEPermission::WriteAuthorized
  );
  service.createCharacteristic(
    AQUASENSE_BLE_PASSWORD_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteAuthenticated | BLEPermission::WriteAuthorized
  );
  BLECharacteristic command = service.createCharacteristic(
    AQUASENSE_BLE_COMMAND_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteOpen
  );
  command.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    const String value = chr.getStringValue();
    if (value == "ADMIN_CLEAR") {
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
      if (peer) {
        clearPeerAdminAuthorization(*peer);
        peer->challengeValid = false;
        peer->challengeTrustSyncAccepted = false;
      }
      pendingBleStatusMessage = "ADMIN_OK|CLEARED";
      bleStatusMsgRequested = true;
      xSemaphoreGive(bleInputMutex);
    } else if (value == "CONNECT") {
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      pendingBleStatusMessage = "FAIL:OFFLINE_MODE";
      bleStatusMsgRequested = true;
      xSemaphoreGive(bleInputMutex);
    } else if (value == "PING") {
      bleStatusQueryRequested = true;
    } else if (value.startsWith("TIME|")) {
      if (!hasAdminSession(conn)) {
        xSemaphoreTake(bleInputMutex, portMAX_DELAY);
        pendingBleStatusMessage = "AUTH_FAIL|ADMIN_REQUIRED";
        bleStatusMsgRequested = true;
        xSemaphoreGive(bleInputMutex);
        return;
      }
      const String epochText = value.substring(5);
      bool digitsOnly = epochText.length() == 10;
      for (size_t i = 0; digitsOnly && i < epochText.length(); i++) {
        digitsOnly = epochText[i] >= '0' && epochText[i] <= '9';
      }
      const unsigned long epoch = digitsOnly ? strtoul(epochText.c_str(), nullptr, 10) : 0;
      if (digitsOnly && epoch > 1700000000UL) {
        xSemaphoreTake(bleInputMutex, portMAX_DELAY);
        pendingTimeEpoch = epoch;
        timeSyncFromBleRequested = true;
        xSemaphoreGive(bleInputMutex);
      }
    } else if (value.startsWith("CYCLE|")) {
      String cycleAuthorizationPacket;
      if (!consumeAuthorizedCycleCommand(conn, value, cycleAuthorizationPacket)) {
        xSemaphoreTake(bleInputMutex, portMAX_DELAY);
        pendingBleStatusMessage = "CYCLE_FAIL|AUTH";
        bleStatusMsgRequested = true;
        xSemaphoreGive(bleInputMutex);
        return;
      }
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      if (!cycleCommandRequested) {
        pendingCycleCommand = value;
        pendingCycleAuthorization = cycleAuthorizationPacket;
        cycleCommandRequested = true;
      } else {
        pendingBleStatusMessage = "CYCLE_FAIL|BUSY";
        bleStatusMsgRequested = true;
      }
      xSemaphoreGive(bleInputMutex);
    } else if (value == "MODE|A") {
      if (!hasAdminSession(conn)) {
        xSemaphoreTake(bleInputMutex, portMAX_DELAY);
        pendingBleStatusMessage = "AUTH_FAIL|ADMIN_REQUIRED";
        bleStatusMsgRequested = true;
        xSemaphoreGive(bleInputMutex);
        return;
      }
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      bleModePushRequested = true;
      pendingBleStatusMessage = "MODE_OK|A";
      bleStatusMsgRequested = true;
      bleStatePushRequested = true;
      xSemaphoreGive(bleInputMutex);
    } else if (value.startsWith("MODE|")) {
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      pendingBleStatusMessage = "MODE_FAIL|UNSUPPORTED";
      bleStatusMsgRequested = true;
      xSemaphoreGive(bleInputMutex);
    }
  });

  bleAdminChallenge = service.createCharacteristic(
    AQUASENSE_BLE_ADMIN_CHALLENGE_CHAR,
    BLEProperty::Read,
    BLEPermission::ReadOpen
  );
  bleAdminChallenge.onRead([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    uint8_t randomBytes[16];
    esp_fill_random(randomBytes, sizeof(randomBytes));
    const String challenge = encodeHex(randomBytes, sizeof(randomBytes));
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), true);
    if (peer) {
      peer->challengeHex = challenge;
      peer->challengeStartedMs = millis();
      peer->challengeValid = true;
      peer->challengeTrustSyncAccepted = false;
      peer->cycleAuthorizationValid = false;
    }
    xSemaphoreGive(bleInputMutex);
    chr.setValue(challenge);
  });

  bleAdminAuth = service.createCharacteristic(
    AQUASENSE_BLE_ADMIN_AUTH_CHAR,
    BLEProperty::Read | BLEProperty::Write,
    BLEPermission::ReadAuthenticated | BLEPermission::WriteAuthenticated
  );
  bleAdminAuth.onRead([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    String result = "ADMIN_FAIL|AUTH";
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
    if (peer) result = peer->authResult;
    xSemaphoreGive(bleInputMutex);
    chr.setValue(result);
  });
  bleAdminAuth.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    const String chunk = chr.getStringValue();
    String packet;
    String result;
    bool packetComplete = false;
    uint8_t chunkHeader[2];
    if (chunk.length() < 7 || chunk[0] != '~' || chunk[5] != ':' ||
        !decodeHex(chunk.substring(1, 5), chunkHeader, sizeof(chunkHeader))) {
      result = "ADMIN_FAIL|CHUNK";
    } else {
      const long chunkIndex = chunkHeader[0];
      const long chunkCount = chunkHeader[1];
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), true);
      if (!peer || chunkIndex < 0 || chunkCount < 1 || chunkCount > 255 ||
          chunkIndex >= chunkCount || chunk.length() - 6 > BLE_ADMIN_PACKET_MAX_BYTES) {
        result = "ADMIN_FAIL|CHUNK";
        if (peer) {
          peer->authPacketReceiving = false;
          peer->authPacketBuffer = "";
        }
      } else {
        const unsigned long now = millis();
        if (chunkIndex == 0) {
          peer->authPacketReceiving = true;
          peer->authPacketExpectedIndex = 0;
          peer->authPacketChunkCount = static_cast<uint8_t>(chunkCount);
          peer->authPacketStartedMs = now;
          peer->authPacketBuffer = "";
        }
        const bool validSequence = peer->authPacketReceiving &&
          peer->authPacketChunkCount == static_cast<uint8_t>(chunkCount) &&
          peer->authPacketExpectedIndex == static_cast<uint8_t>(chunkIndex) &&
          now - peer->authPacketStartedMs < BLE_ADMIN_PACKET_TTL_MS &&
          peer->authPacketBuffer.length() + chunk.length() - 6 <= BLE_ADMIN_PACKET_MAX_BYTES;
        if (!validSequence) {
          peer->authPacketReceiving = false;
          peer->authPacketBuffer = "";
          result = "ADMIN_FAIL|CHUNK";
        } else {
          peer->authPacketBuffer += chunk.substring(6);
          peer->authPacketExpectedIndex++;
          if (peer->authPacketExpectedIndex == peer->authPacketChunkCount) {
            packet = peer->authPacketBuffer;
            peer->authPacketReceiving = false;
            peer->authPacketBuffer = "";
            packetComplete = true;
          } else {
            result = "ADMIN_WAIT|CHUNK";
          }
        }
      }
      xSemaphoreGive(bleInputMutex);
    }

    if (packetComplete && packet.startsWith("CLAIM_CHALLENGE|")) {
      // Claiming a device needs the server, which offline mode does not use.
      result = "CLAIM_FAIL|VERIFY";
    } else if (packetComplete) {
      verifyAdminAuthPacket(packet, conn, result);
    }
    setAdminAuthResult(conn, result);
    chr.setValue(result);
  });

  bleDeviceId = service.createCharacteristic(
    AQUASENSE_BLE_DEVICE_ID_CHAR,
    BLEProperty::Read,
    BLEPermission::ReadOpen
  );
  bleDeviceId.onRead([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    (void)conn;
    chr.setValue(provisionedDeviceId);
  });
  bleDeviceId.setValue(provisionedDeviceId);
  bleDeviceIdReady = true;

  bleStatus = service.createCharacteristic(
    AQUASENSE_BLE_STATUS_CHAR,
    BLEProperty::Read | BLEProperty::Notify,
    BLEPermission::ReadOpen
  );
  setBleCharacteristicText(bleStatus, "READY");
  bleStatusReady = true;

  bleTurbidity = service.createCharacteristic(
    AQUASENSE_BLE_TURBIDITY_CHAR,
    BLEProperty::Read | BLEProperty::Notify,
    BLEPermission::ReadOpen
  );
  setBleCharacteristicText(bleTurbidity, "T2|S|0|0|0||0|-1|null|0|null");
  bleTurbidityReady = true;

  bleCycle = service.createCharacteristic(
    AQUASENSE_BLE_CYCLE_CHAR,
    BLEProperty::Read | BLEProperty::Notify,
    BLEPermission::ReadOpen
  );
  bleCycleReady = true;
  notifyBleCycleState();

  bleMode = service.createCharacteristic(
    AQUASENSE_BLE_MODE_CHAR,
    BLEProperty::Read | BLEProperty::Notify,
    BLEPermission::ReadOpen
  );
  bleModeReady = true;
  notifyBleMode();
  bleAdminChallenge.setValue("");
  bleAdminAuth.setValue("ADMIN_FAIL|AUTH");

  if (!server.start()) {
    bleStatusReady = false;
    bleTurbidityReady = false;
    bleCycleReady = false;
    bleModeReady = false;
    bleAdminChallenge = BLECharacteristic();
    bleAdminAuth = BLECharacteristic();
    bleDeviceId = BLECharacteristic();
    Serial.println("[BLE] Could not start GATT server");
    return;
  }

  BLEAdvertising advertising = BLE.getAdvertising();
  advertising.addServiceUUID(AQUASENSE_BLE_SERVICE);
  advertising.setScanResponse(true);
  if (!BLE.startAdvertising()) {
    Serial.println("[BLE] Could not start advertising");
    return;
  }

  Serial.printf("[BLE] Advertising as %s (offline monitoring)\n", AQUASENSE_BLE_NAME);
}

void serviceBleAdvertising() {
  if (!bleAdvertisingRestartNeeded || bleClientConnected) return;
  if (millis() - bleDisconnectMs < BLE_ADV_RESTART_DELAY_MS) return;
  if (BLE.startAdvertising()) {
    bleAdvertisingRestartNeeded = false;
    Serial.println("[BLE] Restarted advertising");
  } else {
    bleDisconnectMs = millis();
    Serial.println("[BLE] Failed to restart advertising; retrying");
  }
}

void serviceBleTimeSync() {
  if (!bleInputMutex) return;
  unsigned long epoch = 0;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  if (timeSyncFromBleRequested) {
    timeSyncFromBleRequested = false;
    epoch = pendingTimeEpoch;
  }
  xSemaphoreGive(bleInputMutex);
  if (epoch <= 1700000000UL) return;
  if (!isTimeSynced()) {
    struct timeval tv;
    tv.tv_sec = static_cast<time_t>(epoch);
    tv.tv_usec = 0;
    settimeofday(&tv, nullptr);
    Serial.printf("[TIME] Clock synchronized from BLE (%lu)\n", epoch);
  }
}

void serviceBleTurbidity() {
  const unsigned long now = millis();
  if (bleInputMutex) {
    String queuedStatus;
    bool sendQueuedStatus = false;
    bool pushMode = false;
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    if (bleStatusMsgRequested) {
      queuedStatus = pendingBleStatusMessage;
      pendingBleStatusMessage = "";
      bleStatusMsgRequested = false;
      sendQueuedStatus = true;
    }
    if (bleModePushRequested) {
      bleModePushRequested = false;
      pushMode = true;
    }
    xSemaphoreGive(bleInputMutex);
    if (pushMode) notifyBleMode();
    if (sendQueuedStatus && !queuedStatus.isEmpty()) notifyBleStatus(queuedStatus);
  }
  if (bleStatusQueryRequested) {
    bleStatusQueryRequested = false;
    notifyBleStatus(String("STATE|WIFI=0|MQTT=0|BLE=") +
      (bleClientConnected ? "1" : "0"));
    bleStatePushRequested = true;
  }
  if (bleStatePushRequested) {
    if (!bleClientConnected || now - bleConnectPushMs >= 500) {
      bleStatePushRequested = false;
      notifyBleTurbidity();
      notifyBleCycleState();
      notifyBleMode();
      lastBleTurbidityNotifyMs = now;
      return;
    }
  }

  if (bleClientConnected && (now - lastBleTurbidityNotifyMs >= BLE_TURBIDITY_NOTIFY_INTERVAL_MS)) {
    notifyBleTurbidity();
    lastBleTurbidityNotifyMs = now;
  }

  if (bleClientConnected && (now - lastBleHeartbeatMs >= BLE_HEARTBEAT_INTERVAL_MS)) {
    lastBleHeartbeatMs = now;
    notifyBleStatus("STATE|WIFI=0|MQTT=0|BLE=1");
  }
}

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

bool isCycleAuthorizationForCommand(const String& packet, const String& command) {
  if (packet.length() > 8192) return false;
  String fields[5];
  if (!splitAuthorizationPacket(packet, fields, 5) ||
      fields[0] != "CYCLE_AUTH" ||
      !isHexField(fields[1], 32) ||
      !isHexField(fields[2], 64) ||
      !isHexField(fields[3], 128) ||
      fields[4].isEmpty() ||
      fields[4].length() > 512) {
    return false;
  }

  for (size_t i = 0; i < fields[4].length(); i++) {
    const char character = fields[4][i];
    if (!((character >= 'A' && character <= 'Z') ||
          (character >= 'a' && character <= 'z') ||
          (character >= '0' && character <= '9') ||
          character == '-' || character == '_')) {
      return false;
    }
  }

  uint8_t digest[32];
  size_t digestLength = 0;
  if (psa_hash_compute(
        PSA_ALG_SHA_256,
        reinterpret_cast<const uint8_t*>(command.c_str()),
        command.length(),
        digest,
        sizeof(digest),
        &digestLength) != PSA_SUCCESS || digestLength != sizeof(digest)) {
    return false;
  }
  return fields[2].equalsIgnoreCase(encodeHex(digest, sizeof(digest)));
}

void serviceCycleCommand() {
  if (!bleInputMutex) return;
  String command;
  String authorizationPacket;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  if (cycleCommandRequested) {
    command = pendingCycleCommand;
    authorizationPacket = pendingCycleAuthorization;
    pendingCycleCommand = "";
    pendingCycleAuthorization = "";
    cycleCommandRequested = false;
  }
  xSemaphoreGive(bleInputMutex);
  if (command.isEmpty()) return;

  const int first = command.indexOf('|');
  const int second = command.indexOf('|', first + 1);
  const int third = command.indexOf('|', second + 1);
  if (first < 0 || second < 0 || third < 0) {
    notifyBleStatus("CYCLE_FAIL|COMMAND");
    return;
  }
  const String action = command.substring(first + 1, second);
  const String cycleId = command.substring(second + 1, third);
  const String operationId = command.substring(third + 1);
  const bool validAction = action == "start" || action == "complete" || action == "cancel";
  const bool validCycleId = cycleId == "offline" || isUuidV4(cycleId);
  if (!validAction || !isUuidV4(operationId) ||
      (action == "start" ? !cycleId.isEmpty() : !validCycleId)) {
    notifyBleStatus("CYCLE_FAIL|COMMAND");
    return;
  }
  if (!isCycleAuthorizationForCommand(authorizationPacket, command)) {
    notifyBleStatus("CYCLE_FAIL|AUTH");
    return;
  }

  const unsigned long nowEpoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
  if (action == "start") {
    if (localCycleLastStartOpId == operationId) {
      notifyBleStatus("CYCLE_OK|start");
      notifyBleCycleState(operationId);
      return;
    }
    if (localCycleActive) {
      notifyBleStatus("CYCLE_FAIL|ACTIVE");
      return;
    }
    localCycleNumber++;
    localCycleActive = true;
    localCycleState = "in_progress";
    localCycleMode = "offline";
    localCycleInitialNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
    localCycleFinalNtu = NAN;
    localCycleStartedEpoch = nowEpoch;
    localCycleEndedEpoch = 0;
    localCycleLastStartOpId = operationId;
    saveLocalCycleState();
    notifyBleStatus("CYCLE_OK|start");
    notifyBleCycleState(operationId);
    Serial.printf("[CYCLE] Offline cycle #%lu started (initial NTU=%.2f)\n", (unsigned long)localCycleNumber, std::isfinite(localCycleInitialNtu) ? localCycleInitialNtu : -1.0f);
  } else if (action == "complete") {
    if (localCycleLastEndOpId == operationId && localCycleState == "completed") {
      notifyBleStatus("CYCLE_OK|complete");
      notifyBleCycleState(operationId);
      return;
    }
    if (!localCycleActive) {
      notifyBleStatus("CYCLE_FAIL|NO_ACTIVE");
      return;
    }
    localCycleActive = false;
    localCycleState = "completed";
    localCycleMode = "offline";
    localCycleFinalNtu = latestValid && std::isfinite(latestNtu) ? latestNtu : NAN;
    localCycleEndedEpoch = nowEpoch;
    localCycleLastEndOpId = operationId;
    saveLocalCycleState();
    notifyBleStatus("CYCLE_OK|complete");
    notifyBleCycleState(operationId);
    Serial.printf("[CYCLE] Offline cycle #%lu completed (final NTU=%.2f)\n", (unsigned long)localCycleNumber, std::isfinite(localCycleFinalNtu) ? localCycleFinalNtu : -1.0f);
  } else {
    if (localCycleLastEndOpId == operationId && localCycleState == "cancelled") {
      notifyBleStatus("CYCLE_OK|cancel");
      notifyBleCycleState(operationId);
      return;
    }
    if (!localCycleActive) {
      notifyBleStatus("CYCLE_FAIL|NO_ACTIVE");
      return;
    }
    localCycleActive = false;
    localCycleState = "cancelled";
    localCycleMode = "offline";
    localCycleFinalNtu = NAN;
    localCycleEndedEpoch = nowEpoch;
    localCycleLastEndOpId = operationId;
    saveLocalCycleState();
    notifyBleStatus("CYCLE_OK|cancel");
    notifyBleCycleState(operationId);
    Serial.printf("[CYCLE] Offline cycle #%lu cancelled\n", (unsigned long)localCycleNumber);
  }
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
  const float avgMilliVolts = static_cast<float>(sumMv) / (end - start);
  const float avgMedianMilliVolts = static_cast<float>(sumMedianMv) / (end - start);

  latestGpio4Mv     = avgMilliVolts;
  latestSpreadMv = sampleBufMv[end - 1] - sampleBufMv[start];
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

  if (blePairingPasskeyUntilMs != 0 &&
      static_cast<long>(blePairingPasskeyUntilMs - now) > 0) {
    const unsigned long remainingMs = blePairingPasskeyUntilMs - now;
    const unsigned long remainingSeconds = (remainingMs + 999UL) / 1000UL;
    display.clearDisplay();
    display.setTextSize(1);
    display.setCursor(13, 0);
    display.print("BLUETOOTH PAIRING");
    display.drawLine(0, 9, 127, 9, SSD1306_WHITE);
    display.setCursor(43, 12);
    display.print("Passkey");
    display.setTextSize(2);
    display.setCursor(28, 21);
    display.printf("%06lu", static_cast<unsigned long>(blePairingPasskey));
    display.setTextSize(1);
    display.setCursor(22, 43);
    display.print("Enter on phone");
    display.setCursor(25, 55);
    display.printf("Expires in %02lu:%02lu",
                   remainingSeconds / 60UL,
                   remainingSeconds % 60UL);
    display.display();
    return;
  }

  const bool hasValidReading = latestValid && std::isfinite(latestNtu) &&
      latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
  int cleanPct = 0;
  if (hasValidReading) {
    const float rawPct = (1.0f - (latestNtu / AQUASENSE_NTU_MAX_VALUE)) * 100.0f;
    cleanPct = static_cast<int>(lroundf(rawPct));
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

bool isUuidV4(const String& value) {
  if (value.length() != 36) return false;
  for (size_t i = 0; i < value.length(); i++) {
    if (i == 8 || i == 13 || i == 18 || i == 23) {
      if (value[i] != '-') return false;
      continue;
    }
    const char c = value[i];
    if (!isxdigit(static_cast<unsigned char>(c))) return false;
  }
  return value[14] == '4' && (value[19] == '8' || value[19] == '9' ||
         value[19] == 'a' || value[19] == 'A' || value[19] == 'b' ||
         value[19] == 'B');
}