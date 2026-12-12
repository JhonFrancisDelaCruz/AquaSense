// AquaSense - ESP32-S3 analog turbidity monitor -> EMQX Cloud -> Supabase

#include <WiFi.h>
#include <WebServer.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>
#include <PubSubClient.h>
#include <Wire.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <time.h>
#include <ctype.h>
#include <Preferences.h>
#include <LittleFS.h>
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
#include "mqtt_secrets.h"  // Local-only credentials and verified EMQX CA; never commit this file.
#include "admin_auth_policy.h"

#ifndef AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX
#define AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX "749a4b52adc86370a8b748b7fd55d08950c650e295dc80c35555004f7dba533bf8f9d9074ed855b4b31e40e5c1cd83840b26627545036e861160e006e561bdfe"
#endif

// Root CA certificate used to verify the Supabase server.
static const char SUPABASE_ROOT_CA[] PROGMEM = R"EOF(
-----BEGIN CERTIFICATE-----
MIIFazCCA1OgAwIBAgIRAIIQz7DSQONZRGPgu2OCiwAwDQYJKoZIhvcNAQELBQAw
TzELMAkGA1UEBhMCVVMxKTAnBgNVBAoTIEludGVybmV0IFNlY3VyaXR5IFJlc2Vh
cmNoIEdyb3VwMRUwEwYDVQQDEwxJU1JHIFJvb3QgWDEwHhcNMTUwNjA0MTEwNDM4
WhcNMzUwNjA0MTEwNDM4WjBPMQswCQYDVQQGEwJVUzEpMCcGA1UEChMgSW50ZXJu
ZXQgU2VjdXJpdHkgUmVzZWFyY2ggR3JvdXAxFTATBgNVBAMTDElTUkcgUm9vdCBY
MTCCAiIwDQYJKoZIhvcNAQEBBQADggIPADCCAgoCggIBAK3oJHP0FDfzm54rVygc
h77ct984kIxuPOZXoHj3dcKi/vVqbvYATyjb3miGbESTtrFj/RQSa78f0uoxmyF
+0TM8ukj13Xnfs7j/EvEhmkvBioZxaUpmZmyPfjxwv60pIgbz5MDmgK7iS4+3mX
6UA5/TR5d8mUgjU+g4rk8Kb4Mu0UlXjIB0ttov0DiNewNwIRt18jA8+o+u3dpjq
+sWT8KOEUt+zwvo/7V3LvSye0rgTBIlDHCNAymg4VMk7BPZ7hm/ELNKjD+Jo2FR3
qyHB5T0Y3HsLuJvW5iB4YlcNHlsdu87kGJ55tukmi8mxdAQ4Q7e2RCOFvu396j3
x+UCB5iPNgiV5+I3lg02dZ77DnKxHZu8A/lJBdiB3QW0KtZB6awBdpUKD9jf1b0
SHzUvKBds0pjBqAlkd25HN7rOrFleaJ1/ctaJxQZBKT5ZPt0m9STJEadao0xAH0
ahmbWnOlFuhjuefXKnEgV4We0+UXgVCwOPjdAvBbI+e0ocS3MFEvzG6uBQE3xDk
3SzynTnjh8BCNAw1FtxNrQHusEwMFxIt4I7mKZ9YIqioymCzLq9gwQbooMDQaHWB
fEbwrbwqHyGO0aoSCqI3Haadr8faqU9GY/rOPNk3sgrDQoo//fb4hVC1CLQJ13he
f4Y53CIrU7m2Ys6xt0nUW7/vGT1M0NPAgMBAAGjQjBAMA4GA1UdDwEB/wQEAwIB
BjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQWBBR5tFnme7bl5AFzgAiIyBpY9umb
bjANBgkqhkiG9w0BAQsFAAOCAgEAVR9YqbyyqFDQDLHYGmkgJykIrGF1XIpu+IL
laS/V9lZLubhzEFnTIZd+50xx+7LSYK05qAvqFyFWhfFQDlnrzuBZ6brJFe+GnY
+EgPbk6ZGQ3BebYhtF8GaV0nxvwuo77x/Py9auJ/GpsMiu/X1+mvoiBOv/2X/qk
SsisRcOj/KKNFtY2PwByVS5uCbMiogziUwthDyC3+6WVwW6LLv3xLfHTjuCvjHI
InNzktHCgKQ5ORAzI4JMPJ+GslWYHb4phowim57iaztXOoJwTdwJx4nLCgdNbOhd
jsnvzqvHu7UrTkXWStAmzOVyyghqpZXjFaH3pO3JLF+l+/+sKAIuvtd7u+Nxe5AW
0wdeRlN8NwdCjNPElpzVmbUq4JUagEiuTDkHzsxHpFKVK7q4+63SM1N95R1NbdWh
scdCb+ZAJzVcoyi3B43njTOQ5yOf+1CceWxG1bQVs5ZufpsMljq4Ui0/1lvh+wjC
hP4kqKOJ2qxq4RgqsahDYVvTH9w7jXbyLeiNdd8XM2w9U/t7y0Ff/9yi0GE44Za4
rF2LN9d11TPAmRGunUHBcnWEvgJBQl9nJEiU0Zsnvgc/ubhPgXRR4Xq37Z0j4r7g
1SgEEzwxA57demyPxgcYxn/eR44/KJ4EBs+lVDR3veyJm+kXQ99b21/+jh5Xos1An
X5iItreGCc=
-----END CERTIFICATE-----
)EOF";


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
const unsigned long SEND_INTERVAL_MS   = AQUASENSE_MQTT_PUBLISH_INTERVAL_MS;
const unsigned long RETRY_DELAY_MS     = 15000;
const unsigned long WIFI_RETRY_MS      = 10000;
const unsigned long WIFI_RETRY_BLE_MS  = 30000;  // back off Wi-Fi scans while BLE live mode is active
const unsigned long OLED_PERIOD_MS     = 500;
const unsigned long PROVISION_TIMEOUT_MS = 45000;
const unsigned long BLE_ADV_RESTART_DELAY_MS = 250;
const unsigned long BLE_HEARTBEAT_INTERVAL_MS = 10000UL;
const int           HTTP_TIMEOUT_MS    = 5000;

// ===================== STATE =====================

Adafruit_SSD1306 display(128, 64, &Wire, -1);
Preferences prefs;
Preferences adminAuthPrefs;
String provisionedDeviceId = AQUASENSE_DEVICE_ID;
String provisionedDeviceSecret = AQUASENSE_DEVICE_SECRET;
uint16_t rgbMuddyAdcThreshold = CLARITY_CLOUDY_REFERENCE_ADC;
uint16_t rgbClearAdcThreshold = CLARITY_CLEAR_REFERENCE_ADC;
SemaphoreHandle_t bleInputMutex = nullptr;
WiFiClientSecure mqttTls;
PubSubClient mqttClient(mqttTls);
WebServer offlineHttpServer(80);
bool offlineHttpServerReady = false;
String deviceMqttTopic =
  String("aquasense/devices/") + AQUASENSE_DEVICE_ID + "/turbidity";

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
  String claimId;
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
bool pendingBlePersistFlag = false;

// Persisted reading information
String latestPersistReadingId = "";
unsigned long latestPersistEpoch = 0;

// BLE time synchronization
volatile unsigned long pendingTimeEpoch = 0;
volatile bool timeSyncFromBleRequested = false;

// Wi-Fi provisioning
String pendingSsid;
String pendingPassword;
String provisioningSsid;
String provisioningPassword;
bool wifiConfigRequested = false;
bool pendingWifiInputInvalid = false;
bool provisioningActive = false;
bool provisioningWifiConnected = false;
unsigned long provisioningStartedMs = 0;
unsigned long provisioningWifiConnectedMs = 0;
unsigned long lastProvisionTlsCheckMs = 0;
uint8_t provisionTlsAttempts = 0;
String savedSsid;
String savedPassword;

// Filtration cycle commands
String pendingCycleCommand;
String pendingCycleAuthorization;
bool cycleCommandRequested = false;

String pendingDeviceClaimId;
String pendingDeviceClaimChallenge;
String pendingDeviceClaimSessionChallenge;
uint16_t pendingDeviceClaimConnectionHandle = 0;
bool deviceClaimVerificationRequested = false;
bool deviceClaimVerificationInProgress = false;

// Storage and connectivity
unsigned long nextQueueAttemptMs = 0;
bool oledOk = false;
bool storageOk = false;

// Local filtration cycle state
bool localCycleActive = false;
uint32_t localCycleNumber = 0;
int localCycleInitialAdc = -1;
int localCycleFinalAdc = -1;
unsigned long localCycleStartedEpoch = 0;
unsigned long localCycleEndedEpoch = 0;
String localCycleState = "idle";
String localCycleMode = "offline";
String localCycleLastStartOpId = "";
String localCycleLastEndOpId = "";

// Sensor sampling (milliVolts from analogReadMilliVolts)
int sampleBufAdc[NUM_SAMPLES];
int sampleBufMv[NUM_SAMPLES];
int sampleBufMedianMv[NUM_SAMPLES];
int medianMvWindow[TURBIDITY_MEDIAN_WINDOW_SIZE] = {};
uint8_t medianMvSampleCount = 0;
uint8_t medianMvWriteIndex = 0;
uint8_t sampleIdx = 0;
unsigned long lastSampleMs = 0;

// Latest sensor reading
int   latestRawAdc = -1;       // most recent instantaneous 12-bit ADC sample
int   latestAdc = -1;          // trimmed mean of raw 12-bit ADC counts
int   latestSpread = 0;        // spread of the trimmed raw ADC counts
float latestGpio4Mv = NAN;
float latestSensorV = NAN;     // reconstructed, unfiltered SEN0189 AO voltage
float latestMedianSensorV = NAN;
float latestFilteredSensorV = NAN;
float latestEmaStepV = NAN;
float latestRawNtu = NAN;      // calculated from the unfiltered window-average voltage
float latestNtu = NAN;         // calculated from the filtered sensor voltage
float latestClarityPercentage = NAN; // firmware-calculated clarity percentage from ADC references
bool  latestValid = false;
const char* invalidWhy = "Starting";
const char* latestStatusStr = "Starting";
int previousWindowAdc = -1;
uint8_t stableWindowCount = 0;

// Wi-Fi and MQTT state
bool wasConnected = false;
bool timeSyncStarted = false;
unsigned long lastWifiAttemptMs = 0;
unsigned long lastMqttAttemptMs = 0;

// Reading upload schedule
bool firstSendDue = true;
unsigned long lastCycleMs = 0;

// OLED refresh
unsigned long lastOledMs = 0;

// ===================== FUNCTION DECLARATIONS =====================
void connectWiFi();
void startOfflineAccessPoint();
void handleOfflineHttpRequests();
void sendOfflineJson(int statusCode, const String& body);
void startBleProvisioning();
void serviceBleProvisioning();
void serviceBleTimeSync();
void serviceBleAdvertising();
void serviceBleTurbidity();
void serviceCycleCommand();
void serviceDeviceClaimVerification();
void loadLocalCycleState();
void saveLocalCycleState();
void loadAdminAuthorizationState();
void notifyBleStatus(const String& message);
void notifyBleTurbidity(bool includePersistId);
void notifyBleCycleState(const String& opId = "");
void notifyBleMode();
void checkWiFiConnection();
void readTurbiditySensor();
void filterSensorReadings();
const char* classifyWaterQuality(float sensorVoltage);
bool isUuidV4(const String& value);
bool isHexField(const String& value, size_t expectedLength);
bool isCompleteQueueRecord(const String& payload);
void quarantineQueueFile(const String& path);
void recoverQueueFiles();
void updateOLED();
void setRgbColor(uint8_t r, uint8_t g, uint8_t b);
void updateRgbStatus();
void handleSendSchedule();
bool isTimeSynced();
bool getSupabaseHost(char* host, size_t hostSize);
String makeReadingId();
bool enqueueReading(const String& readingId, unsigned long epoch);
void syncReadingQueue();
void maintainMqttConnection();
void handleProvisioningSerial();

// ===================== SETUP / LOOP =====================

void handleProvisioningSerial() {
  while (Serial.available() > 0) {
    const char character = static_cast<char>(Serial.read());
    if (character == '\n' || character == '\r') {
      provisioningSerialBuffer.trim();
      if (provisioningSerialBuffer.startsWith("PROVISION|")) {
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
              deviceMqttTopic = String("aquasense/devices/") + provisionedDeviceId + "/turbidity";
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
  savedSsid = prefs.getString("ssid", "");
  savedPassword = prefs.getString("password", "");
  rgbMuddyAdcThreshold = prefs.getUShort("rgb_muddy", CLARITY_CLOUDY_REFERENCE_ADC);
  rgbClearAdcThreshold = prefs.getUShort("rgb_clear", CLARITY_CLEAR_REFERENCE_ADC);
  // Migrate the old factory reference (800/1242) to the measured clear-water
  // range for this ESP32-S3 setup. Keep other user-captured calibration pairs.
  if (rgbClearAdcThreshold > 1100 &&
      rgbMuddyAdcThreshold >= 600 && rgbMuddyAdcThreshold <= 900) {
    rgbMuddyAdcThreshold = CLARITY_CLOUDY_REFERENCE_ADC;
    rgbClearAdcThreshold = CLARITY_CLEAR_REFERENCE_ADC;
    prefs.putUShort("rgb_muddy", rgbMuddyAdcThreshold);
    prefs.putUShort("rgb_clear", rgbClearAdcThreshold);
  }
  if (rgbClearAdcThreshold < rgbMuddyAdcThreshold + 50) {
    rgbMuddyAdcThreshold = CLARITY_CLOUDY_REFERENCE_ADC;
    rgbClearAdcThreshold = CLARITY_CLEAR_REFERENCE_ADC;
  }
  provisionedDeviceId = prefs.getString("device_id", AQUASENSE_DEVICE_ID);
  provisionedDeviceSecret = prefs.getString("device_secret", AQUASENSE_DEVICE_SECRET);
  if (provisionedDeviceId.length() != 36 ||
      provisionedDeviceSecret.length() < 32) {
    provisionedDeviceId = AQUASENSE_DEVICE_ID;
    provisionedDeviceSecret = AQUASENSE_DEVICE_SECRET;
  }
  deviceMqttTopic = String("aquasense/devices/") + provisionedDeviceId + "/turbidity";
  loadLocalCycleState();
  if (adminAuthPrefs.begin("admin_auth", false)) {
    adminAuthStorageReady = true;
    loadAdminAuthorizationState();
  } else {
    Serial.println("[BLE AUTH] Could not open Admin authorization storage");
  }

  // Mount without formatting so a mount problem cannot erase queued readings.
  storageOk = LittleFS.begin(false);
  if (!storageOk) Serial.println("[QUEUE] LittleFS mount failed");
  else {
    if (!LittleFS.exists("/queue") && !LittleFS.mkdir("/queue")) {
      storageOk = false;
      Serial.println("[QUEUE] Could not create queue directory");
    } else {
      recoverQueueFiles();
    }
  }

  bleInputMutex = xSemaphoreCreateMutex();
  if (!bleInputMutex) Serial.println("[BLE] Input mutex creation failed");
  startBleProvisioning();

  analogReadResolution(12);
  analogSetPinAttenuation(SENSOR_PIN, ADC_11db);

  mqttClient.setServer(AQUASENSE_MQTT_HOST, AQUASENSE_MQTT_PORT);
  mqttClient.setKeepAlive(30);
  mqttClient.setSocketTimeout(5);
  mqttClient.setBufferSize(512);
  if (strlen(AQUASENSE_MQTT_CA_CERT) > 0) {
    mqttTls.setCACert(AQUASENSE_MQTT_CA_CERT);
    mqttTls.setTimeout(5000);
  }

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

  Serial.printf("[INFO] Analog-only sensor input on GPIO%d; status=%s until configured calibration limits are supplied.\n",
                SENSOR_PIN, TURBIDITY_CALIBRATED ? "calibrated" : "uncalibrated");
  Serial.println("[INFO] NTU reporting is disabled until the conversion is validated with known-NTU reference solutions.");
  startOfflineAccessPoint();
  if (savedSsid.length()) connectWiFi();
  else Serial.println("[WIFI] No internet network configured. Offline AP remains available.");
}

void loop() {
  handleProvisioningSerial();
  readTurbiditySensor();
  checkWiFiConnection();
  handleOfflineHttpRequests();
  serviceBleAdvertising();
  serviceBleTimeSync();
  serviceBleProvisioning();
  serviceDeviceClaimVerification();
  serviceCycleCommand();
  maintainMqttConnection();
  if (mqttClient.connected()) mqttClient.loop();
  handleSendSchedule();
  serviceBleTurbidity();
  syncReadingQueue();
  updateOLED();
  updateRgbStatus();
  delay(1);
}

// ===================== WI-FI & BLE (CORE 4.0) =====================

void sendOfflineJson(int statusCode, const String& body) {
  offlineHttpServer.sendHeader("Access-Control-Allow-Origin", "*");
  offlineHttpServer.sendHeader("Cache-Control", "no-store");
  offlineHttpServer.send(statusCode, "application/json", body);
}

void startOfflineAccessPoint() {
  WiFi.mode(WIFI_AP_STA);
  const bool started = WiFi.softAP(AQUASENSE_AP_SSID, AQUASENSE_AP_PASSWORD);
  if (!started) {
    Serial.println("[AP] Failed to start AquaSense offline hotspot");
    return;
  }

  offlineHttpServer.on("/api/v1/sensor/settings", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\",\"muddy_adc\":" + String(rgbMuddyAdcThreshold);
    body += ",\"clear_adc\":" + String(rgbClearAdcThreshold);
    body += ",\"adc_higher_is_clearer\":true}";
    sendOfflineJson(200, body);
  });

  offlineHttpServer.on("/api/v1/sensor/settings", HTTP_POST, []() {
    if (!offlineHttpServer.hasArg("muddy_adc") || !offlineHttpServer.hasArg("clear_adc")) {
      sendOfflineJson(400, "{\"error\":\"missing_thresholds\"}");
      return;
    }
    const int muddy = offlineHttpServer.arg("muddy_adc").toInt();
    const int clear = offlineHttpServer.arg("clear_adc").toInt();
    if (muddy < 0 || clear > 4095 || muddy > 4095 || clear < 0 ||
        clear - muddy < 50) {
      sendOfflineJson(400, "{\"error\":\"invalid_thresholds\",\"message\":\"Clear threshold must be at least 50 ADC counts above muddy threshold.\"}");
      return;
    }
    if (!prefs.putUShort("rgb_muddy", static_cast<uint16_t>(muddy)) ||
        !prefs.putUShort("rgb_clear", static_cast<uint16_t>(clear))) {
      sendOfflineJson(500, "{\"error\":\"settings_save_failed\"}");
      return;
    }
    rgbMuddyAdcThreshold = static_cast<uint16_t>(muddy);
    rgbClearAdcThreshold = static_cast<uint16_t>(clear);
    sendOfflineJson(200, "{\"success\":true}");
  });

  offlineHttpServer.on("/api/v1/status", HTTP_GET, []() {
    const bool sensorReady = latestAdc >= 0;
    String body = "{\"connected\":true,\"sensor_connected\":";
    body += sensorReady ? "true" : "false";
    body += ",\"wifi_ap\":true,\"internet\":";
    body += WiFi.status() == WL_CONNECTED ? "true" : "false";
    body += "}";
    sendOfflineJson(200, body);
  });

  offlineHttpServer.on("/api/v1/readings/current", HTTP_GET, []() {
    String body = "{\"device_id\":\"" + provisionedDeviceId + "\",";
    body += "\"raw_adc\":" + String(latestAdc);
    body += ",\"raw_adc_instant\":" + String(latestRawAdc);
    body += ",\"spread\":" + String(latestSpread);
    body += ",\"valid\":" + String(latestValid ? "true" : "false");
    const bool hasNtuEstimate = latestValid && std::isfinite(latestNtu) &&
      latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
    const bool hasNtu = TURBIDITY_NTU_CALIBRATED && hasNtuEstimate;
    body += ",\"ntu_value\":";
    body += hasNtu ? String(latestNtu, 2) : "null";
    body += ",\"ntu_calibrated\":" + String(hasNtu ? "true" : "false");
    body += ",\"ntu_estimate\":";
    body += hasNtuEstimate ? String(latestNtu, 2) : "null";
    body += ",\"ntu_estimated\":" + String(hasNtuEstimate ? "true" : "false");
    body += ",\"sensor_voltage\":";
    body += std::isfinite(latestSensorV) ? String(latestSensorV, 3) : "null";
    body += ",\"clarity_percentage\":";
    body += std::isfinite(latestClarityPercentage) ? String(latestClarityPercentage, 2) : "null";
    body += ",\"water_status\":\"" + String(latestStatusStr) + "\"";
    body += ",\"data_source\":\"physical_sensor\"";
    body += ",\"created_at_epoch\":" + String(isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL);
    body += "}";
    sendOfflineJson(latestAdc >= 0 ? 200 : 503, body);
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
    body += ",\"initial_adc\":" + String(localCycleInitialAdc);
    body += ",\"final_adc\":" + String(localCycleFinalAdc);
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
      localCycleInitialAdc = latestValid && latestAdc >= 0 && latestAdc <= 4095 ? latestAdc : -1;
      localCycleFinalAdc = -1;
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
      localCycleFinalAdc = action == "complete" && latestValid && latestAdc >= 0 && latestAdc <= 4095
        ? latestAdc : -1;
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

void connectWiFi() {
  WiFi.mode(WIFI_AP_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(savedSsid.c_str(), savedPassword.c_str());
  lastWifiAttemptMs = millis();
  Serial.println("[WIFI] Connecting to saved network");
}

void checkWiFiConnection() {
  const unsigned long now = millis();
  const bool connected = (WiFi.status() == WL_CONNECTED);

  if (connected && !wasConnected) {
    wasConnected = true;
    Serial.printf("[WIFI] Connected, IP %s\n", WiFi.localIP().toString().c_str());
    if (!timeSyncStarted) {
      configTime(0, 0, "pool.ntp.org", "time.nist.gov");
      timeSyncStarted = true;
      Serial.println("[TIME] NTP sync started");
    }
  } else if (!connected && wasConnected) {
    wasConnected = false;
    Serial.println("[WIFI] Disconnected");
  }

  const unsigned long retryInterval = bleClientConnected ? WIFI_RETRY_BLE_MS : WIFI_RETRY_MS;
  if (!connected && !provisioningActive && savedSsid.length() &&
      now - lastWifiAttemptMs >= retryInterval) {
    Serial.println("[WIFI] Retrying connection");
    WiFi.disconnect(false, false);
    connectWiFi();
  }
}

bool isTimeSynced() {
  return time(nullptr) > 1700000000;
}

bool getSupabaseHost(char* host, size_t hostSize) {
  const char* scheme = strstr(SUPABASE_FUNCTION_URL, "://");
  if (!scheme || hostSize == 0) return false;

  const char* start = scheme + 3;
  const char* end = strchr(start, '/');
  const size_t length = end ? static_cast<size_t>(end - start) : strlen(start);
  if (length == 0 || length >= hostSize) return false;

  memcpy(host, start, length);
  host[length] = '\0';
  return true;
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

void notifyBleTurbidity(bool includePersistId) {
  if (!bleTurbidityReady) return;
  const unsigned long epoch = includePersistId
    ? latestPersistEpoch
    : (isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL);
  const bool hasPersistId = includePersistId && latestPersistReadingId.length() == 36;
  const char* persistId = hasPersistId ? latestPersistReadingId.c_str() : "";
  const bool hasNtu = TURBIDITY_NTU_CALIBRATED && latestValid && std::isfinite(latestNtu)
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
    "T4|%s|%u|%lu|%s|%u|%s|%.2f",
    turbidityBleStatusCode(),
    hasNtu ? 1U : 0U,
    epoch,
    persistId,
    hasPersistId ? 1U : 0U,
    ntuText,
    latestValid && std::isfinite(latestClarityPercentage)
      ? latestClarityPercentage : -1.0f);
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
    "C|%s|%lu|%d|%d|%lu|%lu|%s|%s",
    localCycleState.c_str(),
    static_cast<unsigned long>(localCycleNumber),
    localCycleInitialAdc,
    localCycleFinalAdc,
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
  localCycleInitialAdc = prefs.getInt("cyc_init_adc", -1);
  localCycleFinalAdc = prefs.getInt("cyc_fin_adc", -1);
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
  if (localCycleInitialAdc < 0 || localCycleInitialAdc > 4095) localCycleInitialAdc = -1;
  if (localCycleFinalAdc < 0 || localCycleFinalAdc > 4095) localCycleFinalAdc = -1;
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
  prefs.putInt("cyc_init_adc", localCycleInitialAdc);
  prefs.putInt("cyc_fin_adc", localCycleFinalAdc);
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
  peer.claimId = "";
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

String queueDeviceClaimVerification(const String& packet, const BLEConnInfo& conn) {
  if (!validAdminConnection(conn)) return "CLAIM_FAIL|PAIRING";

  String fields[4];
  uint8_t claimIdBytes[16];
  uint8_t challengeBytes[32];
  uint8_t sessionChallengeBytes[16];
  if (!splitAuthorizationPacket(packet, fields, 4) ||
      fields[0] != "CLAIM_CHALLENGE" ||
      !uuidToBytes(fields[1].c_str(), claimIdBytes) ||
      !decodeHex(fields[2], challengeBytes, sizeof(challengeBytes)) ||
      !decodeHex(fields[3], sessionChallengeBytes, sizeof(sessionChallengeBytes))) {
    return "CLAIM_FAIL|FORMAT";
  }

  String result = "CLAIM_FAIL|SESSION";
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(conn.getHandle(), false);
  const unsigned long now = millis();
  const bool activeSession = peer && peer->challengeValid &&
    peer->challengeHex.equalsIgnoreCase(fields[3]) &&
    now >= peer->challengeStartedMs &&
    now - peer->challengeStartedMs < BLE_ADMIN_CHALLENGE_TTL_MS;
  if (activeSession && !deviceClaimVerificationRequested &&
      !deviceClaimVerificationInProgress) {
    peer->challengeValid = false;
    peer->challengeTrustSyncAccepted = false;
    peer->claimId = fields[1];
    peer->authResult = "CLAIM_PENDING";
    pendingDeviceClaimId = fields[1];
    pendingDeviceClaimChallenge = fields[2];
    pendingDeviceClaimSessionChallenge = fields[3];
    pendingDeviceClaimConnectionHandle = conn.getHandle();
    deviceClaimVerificationRequested = true;
    result = "CLAIM_PENDING";
  } else if (activeSession) {
    result = "CLAIM_FAIL|BUSY";
  }
  xSemaphoreGive(bleInputMutex);
  return result;
}

bool verifyDeviceClaimOnServer(
  const String& claimId,
  const String& challenge,
  const String& sessionChallenge
) {
  if (WiFi.status() != WL_CONNECTED) return false;

  String url = SUPABASE_FUNCTION_URL;
  const int lastSlash = url.lastIndexOf('/');
  if (lastSlash < 0) return false;
  url = url.substring(0, lastSlash + 1) + "verify-device-claim";

  WiFiClientSecure tls;
  tls.setCACert(SUPABASE_ROOT_CA);
  tls.setTimeout(8000);
  HTTPClient http;
  http.setConnectTimeout(8000);
  http.setTimeout(8000);
  if (!http.begin(tls, url)) return false;

  http.addHeader("Content-Type", "application/json");
  http.addHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
  http.addHeader("x-device-id", provisionedDeviceId);
  http.addHeader("x-device-secret", provisionedDeviceSecret);
  const String body = "{\"claim_id\":\"" + claimId +
    "\",\"challenge\":\"" + challenge +
    "\",\"ble_session_challenge\":\"" + sessionChallenge + "\"}";
  const int responseCode = http.POST((uint8_t*)body.c_str(), body.length());
  http.end();
  return responseCode == 200;
}

void deviceClaimVerificationTask(void* taskParameter) {
  (void)taskParameter;
  String claimId;
  String challenge;
  String sessionChallenge;
  uint16_t connectionHandle = 0;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  claimId = pendingDeviceClaimId;
  challenge = pendingDeviceClaimChallenge;
  sessionChallenge = pendingDeviceClaimSessionChallenge;
  connectionHandle = pendingDeviceClaimConnectionHandle;
  xSemaphoreGive(bleInputMutex);

  const bool verified = verifyDeviceClaimOnServer(
    claimId,
    challenge,
    sessionChallenge
  );
  const String result = verified ? "CLAIM_OK|" + claimId : "CLAIM_FAIL|VERIFY";

  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(connectionHandle, false);
  if (peer && peer->claimId == claimId) peer->authResult = result;
  pendingDeviceClaimId = "";
  pendingDeviceClaimChallenge = "";
  pendingDeviceClaimSessionChallenge = "";
  pendingDeviceClaimConnectionHandle = 0;
  deviceClaimVerificationInProgress = false;
  xSemaphoreGive(bleInputMutex);

  vTaskDelete(nullptr);
}

void serviceDeviceClaimVerification() {
  if (!bleInputMutex) return;
  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  const bool requested = deviceClaimVerificationRequested &&
    !deviceClaimVerificationInProgress;
  if (requested) {
    deviceClaimVerificationRequested = false;
    deviceClaimVerificationInProgress = true;
  }
  xSemaphoreGive(bleInputMutex);
  if (!requested) return;

  const BaseType_t created = xTaskCreate(
    deviceClaimVerificationTask,
    "aqClaimVerify",
    8192,
    nullptr,
    1,
    nullptr
  );
  if (created == pdPASS) return;

  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  BleAdminPeerState* peer = findBleAdminPeer(
    pendingDeviceClaimConnectionHandle,
    false
  );
  if (peer && peer->claimId == pendingDeviceClaimId) {
    peer->authResult = "CLAIM_FAIL|BUSY";
  }
  pendingDeviceClaimId = "";
  pendingDeviceClaimChallenge = "";
  pendingDeviceClaimSessionChallenge = "";
  pendingDeviceClaimConnectionHandle = 0;
  deviceClaimVerificationInProgress = false;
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

  BLECharacteristic ssid = service.createCharacteristic(
    AQUASENSE_BLE_SSID_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteAuthenticated | BLEPermission::WriteAuthorized
  );
  ssid.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    if (!hasAdminSession(conn)) return;
    const String value = chr.getStringValue();
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    pendingSsid = value;
    pendingWifiInputInvalid = pendingSsid.length() > 32 || pendingPassword.length() > 63;
    xSemaphoreGive(bleInputMutex);
    Serial.printf("[BLE] SSID received (%u bytes)\n", (unsigned int)value.length());
  });

  BLECharacteristic password = service.createCharacteristic(
    AQUASENSE_BLE_PASSWORD_CHAR,
    BLEProperty::Write,
    BLEPermission::WriteAuthenticated | BLEPermission::WriteAuthorized
  );
  password.onWrite([](BLECharacteristic& chr, const BLEConnInfo& conn) {
    if (!hasAdminSession(conn)) return;
    const String value = chr.getStringValue();
    xSemaphoreTake(bleInputMutex, portMAX_DELAY);
    pendingPassword = value;
    pendingWifiInputInvalid = pendingSsid.length() > 32 || pendingPassword.length() > 63;
    xSemaphoreGive(bleInputMutex);
    Serial.printf("[BLE] Password received (%u bytes)\n", (unsigned int)value.length());
  });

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
      if (!hasAdminSession(conn)) {
        xSemaphoreTake(bleInputMutex, portMAX_DELAY);
        pendingBleStatusMessage = "AUTH_FAIL|ADMIN_REQUIRED";
        bleStatusMsgRequested = true;
        xSemaphoreGive(bleInputMutex);
        return;
      }
      xSemaphoreTake(bleInputMutex, portMAX_DELAY);
      wifiConfigRequested = true;
      xSemaphoreGive(bleInputMutex);
      Serial.println("[BLE] Provisioning command received: CONNECT");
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
        result = queueDeviceClaimVerification(packet, conn);
        if (result != "CLAIM_PENDING") setAdminAuthResult(conn, result);
        chr.setValue(result);
        return;
      }

    if (packetComplete) verifyAdminAuthPacket(packet, conn, result);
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

  Serial.printf("[BLE] Advertising as %s (Wi-Fi setup + Offline BLE monitoring)\n", AQUASENSE_BLE_NAME);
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
    notifyBleStatus(String("STATE|WIFI=") +
      (WiFi.status() == WL_CONNECTED ? "1" : "0") + "|MQTT=" +
      (mqttClient.connected() ? "1" : "0") + "|BLE=" +
      (bleClientConnected ? "1" : "0"));
    bleStatePushRequested = true;
  }
  if (bleStatePushRequested) {
    if (!bleClientConnected || now - bleConnectPushMs >= 500) {
      bleStatePushRequested = false;
      notifyBleTurbidity(false);
      notifyBleCycleState();
      notifyBleMode();
      lastBleTurbidityNotifyMs = now;
      return;
    }
  }

  if (pendingBlePersistFlag) {
    pendingBlePersistFlag = false;
    notifyBleTurbidity(true);
    lastBleTurbidityNotifyMs = now;
    return;
  }

  if (bleClientConnected && (now - lastBleTurbidityNotifyMs >= BLE_TURBIDITY_NOTIFY_INTERVAL_MS)) {
    notifyBleTurbidity(false);
    lastBleTurbidityNotifyMs = now;
  }

  if (bleClientConnected && (now - lastBleHeartbeatMs >= BLE_HEARTBEAT_INTERVAL_MS)) {
    lastBleHeartbeatMs = now;
    notifyBleStatus(String("STATE|WIFI=") +
      (WiFi.status() == WL_CONNECTED ? "1" : "0") + "|MQTT=" +
      (mqttClient.connected() ? "1" : "0") + "|BLE=1");
  }
}

void serviceBleProvisioning() {
  if (!bleInputMutex) return;
  const unsigned long now = millis();
  bool requestPending = false;
  bool invalidInput = false;
  String requestedSsid;
  String requestedPassword;

  xSemaphoreTake(bleInputMutex, portMAX_DELAY);
  if (wifiConfigRequested && !provisioningActive) {
    requestPending = true;
    wifiConfigRequested = false;
    invalidInput = pendingWifiInputInvalid || pendingSsid.isEmpty();
    requestedSsid = pendingSsid;
    requestedPassword = pendingPassword;
    pendingSsid = "";
    pendingPassword = "";
    pendingWifiInputInvalid = false;
  }
  xSemaphoreGive(bleInputMutex);

  if (requestPending) {
    if (invalidInput) {
      notifyBleStatus("FAIL:SSID_OR_PASSWORD");
      return;
    }
    provisioningSsid = requestedSsid;
    provisioningPassword = requestedPassword;
    WiFi.disconnect(false, false);
    WiFi.mode(WIFI_STA);
    WiFi.begin(provisioningSsid.c_str(), provisioningPassword.c_str());
    provisioningActive = true;
    provisioningWifiConnected = false;
    provisioningStartedMs = now;
    provisioningWifiConnectedMs = 0;
    lastProvisionTlsCheckMs = 0;
    provisionTlsAttempts = 0;
    notifyBleStatus("CONNECTING");
    Serial.println("[WIFI] Connection started (BLE provisioning)");
    return;
  }

  if (!provisioningActive) return;

  // Phase 1: Wait for Wi-Fi association independently from HTTPS/NTP.
  if (!provisioningWifiConnected) {
    if (WiFi.status() == WL_CONNECTED) {
      const size_t ssidStored = prefs.putString("ssid", provisioningSsid);
      const size_t passwordStored = prefs.putString("password", provisioningPassword);
      if (!ssidStored || (!provisioningPassword.isEmpty() && !passwordStored)) {
        provisioningActive = false;
        provisioningSsid = "";
        provisioningPassword = "";
        notifyBleStatus("FAIL:SAVE");
        Serial.println("[BLE] Could not persist Wi-Fi credentials");
        if (savedSsid.length()) connectWiFi();
        return;
      }
      savedSsid = provisioningSsid;
      savedPassword = provisioningPassword;
      provisioningSsid = "";
      provisioningPassword = "";
      provisioningWifiConnected = true;
      provisioningWifiConnectedMs = now;
      lastProvisionTlsCheckMs = 0;
      provisionTlsAttempts = 0;
      wasConnected = true;
      if (!timeSyncStarted) {
        configTime(0, 0, "pool.ntp.org", "time.nist.gov");
        timeSyncStarted = true;
        Serial.println("[TIME] NTP sync started");
      }
      Serial.printf("[WIFI] Connected, IP %s\n", WiFi.localIP().toString().c_str());
      notifyBleStatus("WIFI_CONNECTED");
      notifyBleStatus("INTERNET_CHECKING");
      return;
    }

    if (now - provisioningStartedMs > PROVISION_TIMEOUT_MS) {
      WiFi.disconnect(false, false);
      provisioningActive = false;
      provisioningSsid = "";
      provisioningPassword = "";
      notifyBleStatus("FAIL:WIFI_TIMEOUT");
      Serial.println("[WIFI] Failed: association timeout");
      if (savedSsid.length()) connectWiFi();
    }
    return;
  }

  // Phase 2: Wi-Fi is already connected and saved. Run a bounded HTTPS check without invalidating Wi-Fi.
  if (now - lastProvisionTlsCheckMs < 1500UL) return;
  lastProvisionTlsCheckMs = now;
  provisionTlsAttempts++;

  char supabaseHost[128];
  if (!getSupabaseHost(supabaseHost, sizeof(supabaseHost))) {
    provisioningActive = false;
    provisioningWifiConnected = false;
    Serial.println("[HTTPS] Verification result: invalid URL config");
    notifyBleStatus("READY|NO_HTTPS");
    return;
  }

  WiFiClientSecure tls;
  tls.setCACert(SUPABASE_ROOT_CA);
  tls.setTimeout(3000);
  const bool tlsOk = tls.connect(supabaseHost, 443);
  tls.stop();
  if (tlsOk) {
    provisioningActive = false;
    provisioningWifiConnected = false;
    Serial.println("[HTTPS] Verification result: ok");
    notifyBleStatus("READY");
    return;
  }

  Serial.println("[HTTPS] Verification result: unreachable");
  if (provisionTlsAttempts >= 2 || (now - provisioningWifiConnectedMs >= 6000UL)) {
    provisioningActive = false;
    provisioningWifiConnected = false;
    notifyBleStatus("READY|NO_HTTPS");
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

  const bool isOnlineServerCycle = (WiFi.status() == WL_CONNECTED) &&
    (action == "start" ? !localCycleActive : cycleId.length() == 36);

  if (isOnlineServerCycle) {
    WiFiClientSecure client;
    client.setCACert(SUPABASE_ROOT_CA);
    client.setTimeout(HTTP_TIMEOUT_MS);
    HTTPClient http;
    http.setConnectTimeout(HTTP_TIMEOUT_MS);
    http.setTimeout(HTTP_TIMEOUT_MS);
    String url = SUPABASE_FUNCTION_URL;
    const int lastSlash = url.lastIndexOf('/');
    if (lastSlash < 0) {
      notifyBleStatus("CYCLE_FAIL|URL");
      return;
    }
    url = url.substring(0, lastSlash + 1) + "manage-filtration-cycle";
    if (!http.begin(client, url)) {
      Serial.println("[CYCLE] Server unavailable; recording action offline");
    } else {
      http.addHeader("Content-Type", "application/json");
      http.addHeader("apikey", SUPABASE_PUBLISHABLE_KEY);
      http.addHeader("x-device-id", provisionedDeviceId);
      http.addHeader("x-device-secret", provisionedDeviceSecret);
      String body = "{\"action\":\"" + action + "\",\"operation_id\":\"" + operationId +
        "\",\"admin_authorization\":\"" + authorizationPacket + "\"";
      if (action != "start") body += ",\"cycle_id\":\"" + cycleId + "\"";
      body += "}";
      const int code = http.POST((uint8_t*)body.c_str(), body.length());
      http.end();
      if (code == 200) {
        const unsigned long nowEpoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
        localCycleMode = "online";
        if (action == "start") {
          localCycleNumber++;
          localCycleActive = true;
          localCycleState = "in_progress";
          localCycleInitialAdc = latestValid && latestAdc >= 0 && latestAdc <= 4095 ? latestAdc : -1;
          localCycleFinalAdc = -1;
          localCycleStartedEpoch = nowEpoch;
          localCycleEndedEpoch = 0;
          localCycleLastStartOpId = operationId;
        } else {
          localCycleActive = false;
          localCycleState = (action == "complete") ? "completed" : "cancelled";
          localCycleFinalAdc = (action == "complete" && latestValid && latestAdc >= 0 && latestAdc <= 4095) ? latestAdc : -1;
          localCycleEndedEpoch = nowEpoch;
          localCycleLastEndOpId = operationId;
        }
        saveLocalCycleState();
        notifyBleStatus("CYCLE_OK|" + action);
        notifyBleCycleState(operationId);
        Serial.printf("[CYCLE] %s confirmed by server\n", action.c_str());
        return;
      }
      if (code >= 400 && code < 500) {
        notifyBleStatus("CYCLE_FAIL|HTTP" + String(code));
        Serial.printf("[CYCLE] Server rejected %s (HTTP %d)\n", action.c_str(), code);
        return;
      }
      Serial.printf("[CYCLE] Server unavailable (HTTP %d); recording action offline\n", code);
    }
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
    localCycleInitialAdc = latestValid && latestAdc >= 0 && latestAdc <= 4095 ? latestAdc : -1;
    localCycleFinalAdc = -1;
    localCycleStartedEpoch = nowEpoch;
    localCycleEndedEpoch = 0;
    localCycleLastStartOpId = operationId;
    saveLocalCycleState();
    notifyBleStatus("CYCLE_OK|start");
    notifyBleCycleState(operationId);
    Serial.printf("[CYCLE] Offline cycle #%lu started (initial ADC=%d)\n",
                  (unsigned long)localCycleNumber, localCycleInitialAdc);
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
    localCycleFinalAdc = latestValid && latestAdc >= 0 && latestAdc <= 4095 ? latestAdc : -1;
    localCycleEndedEpoch = nowEpoch;
    localCycleLastEndOpId = operationId;
    saveLocalCycleState();
    notifyBleStatus("CYCLE_OK|complete");
    notifyBleCycleState(operationId);
    Serial.printf("[CYCLE] Offline cycle #%lu completed (final ADC=%d)\n",
                  (unsigned long)localCycleNumber, localCycleFinalAdc);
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
    localCycleFinalAdc = -1;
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
  if (provisioningActive || !latestValid || latestAdc < 0) {
    setRgbColor(0, 0, 255); // Blue: standby or unavailable sensor
    return;
  }

  // Higher ADC counts indicate clearer water on this SEN0189 installation.
  // The middle band is blue because the physical LED has only three colors.
  if (latestAdc >= rgbClearAdcThreshold) {
    setRgbColor(0, 255, 0); // Green: clearer
  } else if (latestAdc <= rgbMuddyAdcThreshold) {
    setRgbColor(255, 0, 0); // Red: muddy
  } else {
    setRgbColor(0, 0, 255); // Blue: intermediate / standby
  }
}

// ===================== SENSOR =====================

void readTurbiditySensor() {
  const unsigned long now = millis();
  if (now - lastSampleMs < TURBIDITY_SAMPLE_INTERVAL_MS) return;
  lastSampleMs = now;

  const int rawAdc = analogRead(SENSOR_PIN);
  const int rawMilliVolts = analogReadMilliVolts(SENSOR_PIN);
  latestRawAdc = rawAdc;
  medianMvWindow[medianMvWriteIndex] = rawMilliVolts;
  medianMvWriteIndex = (medianMvWriteIndex + 1) % TURBIDITY_MEDIAN_WINDOW_SIZE;
  if (medianMvSampleCount < TURBIDITY_MEDIAN_WINDOW_SIZE) medianMvSampleCount++;

  const int medianMilliVolts = medianMvSampleCount == TURBIDITY_MEDIAN_WINDOW_SIZE
    ? medianOfThree(
      medianMvWindow[0],
      medianMvWindow[1],
      medianMvWindow[2])
    : rawMilliVolts;

  sampleBufAdc[sampleIdx] = rawAdc;
  sampleBufMv[sampleIdx] = rawMilliVolts;
  sampleBufMedianMv[sampleIdx++] = medianMilliVolts;
  if (sampleIdx >= NUM_SAMPLES) {
    sampleIdx = 0;
    filterSensorReadings();
  }
}

void filterSensorReadings() {
  const char* filterResponse = "blocked";
  // Sort each measurement stream independently; ADC and calibrated-mV calls are separate conversions.
  int railSampleCount = 0;
  for (int i = 0; i < NUM_SAMPLES; i++) {
    if (sampleBufMv[i] <= TURBIDITY_RAIL_LOW_MV ||
        sampleBufMv[i] >= TURBIDITY_RAIL_HIGH_MV ||
        sampleBufAdc[i] >= TURBIDITY_ADC_RAIL_HIGH_COUNTS) {
      railSampleCount++;
    }
  }

  for (int i = 1; i < NUM_SAMPLES; i++) {
    const int keyAdc = sampleBufAdc[i];
    int j = i - 1;
    while (j >= 0 && sampleBufAdc[j] > keyAdc) {
      sampleBufAdc[j + 1] = sampleBufAdc[j];
      j--;
    }
    sampleBufAdc[j + 1] = keyAdc;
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

  long sumAdc = 0;
  long sumMv = 0;
  long sumMedianMv = 0;
  const int start = TRIM_COUNT;
  const int end   = NUM_SAMPLES - TRIM_COUNT;
  for (int i = start; i < end; i++) {
    sumAdc += sampleBufAdc[i];
    sumMv += sampleBufMv[i];
    sumMedianMv += sampleBufMedianMv[i];
  }
  const float avgAdc = static_cast<float>(sumAdc) / (end - start);
  const float avgMilliVolts = static_cast<float>(sumMv) / (end - start);
  const float avgMedianMilliVolts = static_cast<float>(sumMedianMv) / (end - start);

  latestGpio4Mv     = avgMilliVolts;
  latestSpread      = sampleBufAdc[end - 1] - sampleBufAdc[start];
  latestAdc         = static_cast<int>(avgAdc + 0.5f);
  latestSensorV     = sensorOutputVoltageFromAdcMillivolts(
    avgMilliVolts, TURBIDITY_DIVIDER_MULTIPLIER);
  latestMedianSensorV = sensorOutputVoltageFromAdcMillivolts(
    avgMedianMilliVolts, TURBIDITY_DIVIDER_MULTIPLIER);

  if (railSampleCount > TRIM_COUNT ||
      avgMilliVolts <= TURBIDITY_RAIL_LOW_MV ||
      avgMilliVolts >= TURBIDITY_RAIL_HIGH_MV ||
      latestAdc >= TURBIDITY_ADC_RAIL_HIGH_COUNTS ||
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
    previousWindowAdc = -1;
    stableWindowCount = 0;
  } else if (latestSpread > TURBIDITY_MAX_SPREAD_ADC) {
    latestValid = false;
    invalidWhy = "Unstable";
    latestStatusStr = "STABILIZING";
    latestFilteredSensorV = NAN;
    latestEmaStepV = NAN;
    latestRawNtu = NAN;
    latestNtu = NAN;
    previousWindowAdc = -1;
    stableWindowCount = 0;
  } else {
    const uint8_t nextStableWindowCount = advanceStableWindowCount(
      stableWindowCount,
      previousWindowAdc,
      latestAdc,
      TURBIDITY_MAX_SPREAD_ADC,
      TURBIDITY_STABILITY_WINDOWS);
    const float previousFilteredSensorV = latestFilteredSensorV;
    if (nextStableWindowCount == 1) {
      latestFilteredSensorV = latestMedianSensorV;
      filterResponse = "reset";
    } else {
      latestFilteredSensorV = updateSensorVoltageEma(
        latestFilteredSensorV, latestMedianSensorV, TURBIDITY_EMA_ALPHA);
      filterResponse = "ema";
    }
    latestEmaStepV = std::isfinite(previousFilteredSensorV)
      ? latestFilteredSensorV - previousFilteredSensorV
      : NAN;
    stableWindowCount = nextStableWindowCount;
    previousWindowAdc = latestAdc;
    latestValid = stableWindowCount >= TURBIDITY_STABILITY_WINDOWS;
    latestClarityPercentage = latestValid
      ? clarityPercentageFromAdc(latestAdc, rgbClearAdcThreshold, rgbMuddyAdcThreshold)
      : NAN;
    if (latestValid) {
      invalidWhy = "OK";
      latestStatusStr = classifyWaterQuality(latestClarityPercentage);
    } else {
      invalidWhy = "STABILIZING";
      latestStatusStr = "STABILIZING";
    }
  }

  // NTU is an estimate; clarity percentage drives the Good/Warning/Poor indicator.
  // ADC and voltage remain internal and are not displayed.
  latestRawNtu = latestValid
    ? calculateNTU(latestSensorV, TURBIDITY_V_CLEAR_VOLTS)
    : NAN;
  latestNtu = latestValid
    ? calculateNTU(latestFilteredSensorV, TURBIDITY_V_CLEAR_VOLTS)
    : NAN;
  const char* calculationStatus = isValidCleanWaterVoltage(TURBIDITY_V_CLEAR_VOLTS)
    ? "ready" : "reference_invalid";
  const char* stabilityStatus = latestValid
    ? "stable"
    : (!strcmp(invalidWhy, "STABILIZING") ? "STABILIZING" :
       !strcmp(invalidWhy, "Unstable") ? "unstable" : "invalid");
  Serial.printf(
    "[SENSOR] ntu=%s%.2f valid=%s status=%s stability=%s filter=%s calculation=%s\\n",
    latestValid && std::isfinite(latestNtu) ? "" : "unavailable ",
    latestValid && std::isfinite(latestNtu) ? latestNtu : 0.0f,
    latestValid ? "yes" : "no",
    latestStatusStr,
    stabilityStatus,
    filterResponse,
    calculationStatus);
}

// ===================== CLASSIFICATION =====================

const char* classifyWaterQuality(float clarityPercentage) {
  if (!latestValid) return invalidWhy;
  if (!std::isfinite(clarityPercentage) ||
      clarityPercentage < 0.0f || clarityPercentage > 100.0f) {
    return "Uncalibrated";
  }
  // Relative clarity indicator thresholds; these are not drinking-water standards.
  if (clarityPercentage >= TURBIDITY_CLARITY_GOOD_MIN_PERCENT) return "Good";
  if (clarityPercentage >= TURBIDITY_CLARITY_WARNING_MIN_PERCENT) return "Warning";
  return "Poor";
}

// ===================== OLED =====================

void updateOLED() {
  if (!oledOk) return;
  const unsigned long now = millis();
  if (now - lastOledMs < OLED_PERIOD_MS) return;
  lastOledMs = now;

  const bool wifiOk = WiFi.status() == WL_CONNECTED;
  display.clearDisplay();
  display.setTextColor(SSD1306_WHITE);
  display.setTextSize(1);
  display.setCursor(0, 0);
  display.print("AquaSense");
  display.setCursor(80, 0);
  display.printf("W%c M%c B%c", wifiOk ? '+' : '-', mqttClient.connected() ? '+' : '-',
                 bleClientConnected ? '+' : '-');
  display.drawLine(0, 9, 127, 9, SSD1306_WHITE);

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

  display.setTextSize(1);
  display.setCursor(0, 12);
  display.print("Estimated turbidity");

  display.setTextSize(3);
  display.setCursor(0, 23);
  if (latestValid && std::isfinite(latestNtu) &&
      latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE) {
    display.printf("%.0f", latestNtu);
    display.setTextSize(1);
    display.setCursor(83, 36);
    display.print("NTU");
  } else {
    display.print("--");
  }

  display.setTextSize(1);
  display.setCursor(0, 48);
  if (!latestValid || !std::isfinite(latestNtu)) {
    display.print(!strcmp(latestStatusStr, "STABILIZING") ? "STABILIZING" : "Sensor: waiting");
  } else {
    display.printf("Status: %s", latestStatusStr);
    if (std::isfinite(latestClarityPercentage)) {
      display.printf(" %.0f%%", latestClarityPercentage);
    }
  }

  const char* cycleLabel = localCycleActive ? "ACTIVE" :
    (localCycleState == "completed" ? "DONE" :
     localCycleState == "cancelled" ? "CANCEL" : "IDLE");
  display.setCursor(0, 56);
  display.printf("Cycle: %s", cycleLabel);
  display.display();
}

// ===================== SUPABASE =====================

void handleSendSchedule() {
  unsigned long now = millis();
  if (firstSendDue || now - lastCycleMs >= SEND_INTERVAL_MS) {
    lastCycleMs = now;
    firstSendDue = false;
    if (!latestValid) {
      Serial.println("[QUEUE] Invalid sensor sample skipped");
    } else {
      latestPersistReadingId = makeReadingId();
      latestPersistEpoch = isTimeSynced() ? static_cast<unsigned long>(time(nullptr)) : 0UL;
      pendingBlePersistFlag = true;

      if (!isTimeSynced()) {
        Serial.println("[MQTT] Waiting for NTP before queuing reading to LittleFS");
      } else if (!storageOk) {
      } else if (enqueueReading(latestPersistReadingId, latestPersistEpoch)) {
        Serial.printf("[QUEUE] Captured sensor reading (%s) for later MQTT delivery\n",
                      classifyWaterQuality(latestClarityPercentage));
      } else {
      }
    }
  }
}

String makeReadingId() {
  uint8_t bytes[16];
  esp_fill_random(bytes, sizeof(bytes));
  bytes[6] = (bytes[6] & 0x0F) | 0x40;
  bytes[8] = (bytes[8] & 0x3F) | 0x80;
  char id[37];
  snprintf(id, sizeof(id), "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x",
    bytes[0],bytes[1],bytes[2],bytes[3],bytes[4],bytes[5],bytes[6],bytes[7],bytes[8],bytes[9],bytes[10],bytes[11],bytes[12],bytes[13],bytes[14],bytes[15]);
  return String(id);
}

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

bool isCompleteQueueRecord(const String& payload) {
  if (payload.length() < 2 || payload.length() > 1024 ||
      payload[0] != '{' || payload[payload.length() - 1] != '}') return false;
  const String deviceField = String("\"device_id\":\"") + provisionedDeviceId + "\"";
  if (payload.indexOf(deviceField) < 0 ||
      payload.indexOf("\"valid\":true") < 0 ||
      payload.indexOf("\"mode\":\"analog\"") < 0) return false;

  const String idKey = "\"reading_id\":\"";
  const int idStart = payload.indexOf(idKey);
  if (idStart < 0) return false;
  const int valueStart = idStart + idKey.length();
  const int idEnd = payload.indexOf('"', valueStart);
  if (idEnd < 0 || !isUuidV4(payload.substring(valueStart, idEnd))) return false;

  const String timestampKey = "\"timestamp\":\"";
  const int timestampStart = payload.indexOf(timestampKey);
  if (timestampStart < 0) return false;
  const int isoStart = timestampStart + timestampKey.length();
  const int timestampEnd = payload.indexOf('"', isoStart);
  if (timestampEnd < 0) return false;
  const String timestamp = payload.substring(isoStart, timestampEnd);
  if (timestamp.length() != 20 || timestamp[4] != '-' || timestamp[7] != '-' ||
      timestamp[10] != 'T' || timestamp[13] != ':' || timestamp[16] != ':' ||
      timestamp[19] != 'Z') return false;

  const int ntuKey = payload.indexOf("\"ntu_value\":");
  if (ntuKey < 0) return false;
  const char* ntuStart = payload.c_str() + ntuKey + strlen("\"ntu_value\":");
  char* ntuEnd = nullptr;
  const float ntu = strtof(ntuStart, &ntuEnd);
  if (ntuEnd == ntuStart || (*ntuEnd != ',' && *ntuEnd != '}') ||
      !std::isfinite(ntu) || ntu < 0.0f || ntu > AQUASENSE_NTU_MAX_VALUE) return false;

  return payload.indexOf("\"water_status\":\"Good\"") >= 0 ||
         payload.indexOf("\"water_status\":\"Warning\"") >= 0 ||
         payload.indexOf("\"water_status\":\"Poor\"") >= 0 ||
         payload.indexOf("\"water_status\":\"Uncalibrated\"") >= 0;
}

void quarantineQueueFile(const String& path) {
  if (!LittleFS.exists("/queue/corrupt") && !LittleFS.mkdir("/queue/corrupt")) {
    Serial.println("[QUEUE] Could not create quarantine directory");
    return;
  }
  const int slash = path.lastIndexOf('/');
  const String name = slash >= 0 ? path.substring(slash + 1) : path;
  String destination = "/queue/corrupt/" + name + ".bad";
  unsigned int suffix = 1;
  while (LittleFS.exists(destination)) {
    destination = "/queue/corrupt/" + name + "-" + String(suffix++) + ".bad";
  }
  if (LittleFS.rename(path, destination)) {
    Serial.printf("[QUEUE] Moved malformed record to %s\n", destination.c_str());
  } else {
    Serial.printf("[QUEUE] Could not quarantine malformed record %s\n", path.c_str());
  }
}

void recoverQueueFiles() {
  File dir = LittleFS.open("/queue");
  if (!dir || !dir.isDirectory()) return;
  File entry = dir.openNextFile();
  while (entry) {
    String path = String(entry.name());
    const size_t size = entry.size();
    entry.close();
    if (!path.startsWith("/")) path = "/queue/" + path;
    if (path.endsWith(".tmp")) {
      File staged = LittleFS.open(path, FILE_READ);
      String payload;
      if (staged && size <= 1024) payload = staged.readString();
      if (staged) staged.close();
      String finalPath = path.substring(0, path.length() - 4);
      if (isCompleteQueueRecord(payload) && !LittleFS.exists(finalPath) &&
          LittleFS.rename(path, finalPath)) {
        Serial.printf("[QUEUE] Recovered staged record %s\n", finalPath.c_str());
      } else {
        quarantineQueueFile(path);
      }
    }
    entry = dir.openNextFile();
  }
  dir.close();
}

bool enqueueReading(const String& readingId, unsigned long epoch) {
  if (!storageOk) return false;
  File dir = LittleFS.open("/queue");
  if (!dir || !dir.isDirectory()) return false;
  int count = 0;
  File item = dir.openNextFile();
  while (item) {
    String name = String(item.name());
    if (!item.isDirectory() && name.endsWith(".json")) count++;
    item.close();
    item = dir.openNextFile();
  }
  dir.close();
  if (count >= AQUASENSE_MQTT_QUEUE_CAPACITY) {
    Serial.printf("[QUEUE] Capacity reached (%u pending records)\n", AQUASENSE_MQTT_QUEUE_CAPACITY);
    return false;
  }

  time_t ts = static_cast<time_t>(epoch);
  struct tm utc;
  gmtime_r(&ts, &utc);
  char stamp[25];
  strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%SZ", &utc);

  const bool hasNtu = TURBIDITY_NTU_CALIBRATED && latestValid && std::isfinite(latestNtu)
    && latestNtu >= 0.0f && latestNtu <= AQUASENSE_NTU_MAX_VALUE;
  if (!hasNtu) return false;
  String payload = "{\"device\":\"ESP32-S3\",\"device_id\":\"" + provisionedDeviceId +
    "\",\"reading_id\":\"" + readingId + "\",\"timestamp\":\"" + String(stamp) +
    "\",\"recorded_at\":\"" + String(stamp) +
    "\",\"valid\":true,\"mode\":\"analog\",\"ntu_value\":" + String(latestNtu, 2) +
    ",\"water_status\":\"" + classifyWaterQuality(latestClarityPercentage) +
    "\",\"clarity_percentage\":" + String(latestClarityPercentage, 2) + "}";

  char path[72];
  char tempPath[76];
  snprintf(path, sizeof(path), "/queue/%010lu-%s.json", epoch, readingId.c_str());
  snprintf(tempPath, sizeof(tempPath), "%s.tmp", path);
  if (LittleFS.exists(path) || LittleFS.exists(tempPath)) return false;

  File record = LittleFS.open(tempPath, FILE_WRITE);
  if (!record) return false;
  size_t written = record.print(payload);
  record.flush();
  record.close();
  if (written != payload.length() || !isCompleteQueueRecord(payload)) return false;
  if (!LittleFS.rename(tempPath, path)) return false;
  return true;
}

void syncReadingQueue() {
  if (!storageOk) return;
  const unsigned long now = millis();
  if (now < nextQueueAttemptMs || WiFi.status() != WL_CONNECTED || !isTimeSynced() || !mqttClient.connected()) return;
  File dir = LittleFS.open("/queue");
  if (!dir || !dir.isDirectory()) return;
  String oldest;
  File entry = dir.openNextFile();
  while (entry) {
    String name = String(entry.name());
    if (!name.startsWith("/")) name = "/queue/" + name;
    if (!entry.isDirectory() && name.endsWith(".json") &&
        (oldest.isEmpty() || name < oldest)) oldest = name;
    entry.close();
    entry = dir.openNextFile();
  }
  dir.close();
  if (oldest.isEmpty()) return;
  File record = LittleFS.open(oldest, FILE_READ);
  if (!record) { nextQueueAttemptMs = now + RETRY_DELAY_MS; return; }
  if (record.size() > 1024) {
    record.close();
    quarantineQueueFile(oldest);
    nextQueueAttemptMs = millis() + 250;
    return;
  }
  String payload = record.readString();
  record.close();
  if (!isCompleteQueueRecord(payload)) {
    quarantineQueueFile(oldest);
    nextQueueAttemptMs = millis() + 250;
    return;
  }
  if (mqttClient.publish(deviceMqttTopic.c_str(), payload.c_str(), false)) {
    if (LittleFS.remove(oldest)) {
      Serial.printf("[MQTT] Published and removed %s\n", oldest.c_str());
    } else {
      Serial.printf("[QUEUE] Published %s but could not remove it; retry may be deduplicated\n", oldest.c_str());
    }
    nextQueueAttemptMs = millis() + 250;
  } else {
    nextQueueAttemptMs = millis() + RETRY_DELAY_MS;
    Serial.printf("[MQTT] Publish failed; retained %s for retry\n", oldest.c_str());
  }
}

void maintainMqttConnection() {
  if (mqttClient.connected() || WiFi.status() != WL_CONNECTED) return;
  const unsigned long now = millis();
  if (now - lastMqttAttemptMs < AQUASENSE_MQTT_RECONNECT_INTERVAL_MS) return;
  lastMqttAttemptMs = now;
  if (!strlen(AQUASENSE_MQTT_USERNAME) || !strlen(AQUASENSE_MQTT_PASSWORD) ||
      !strstr(AQUASENSE_MQTT_CA_CERT, "BEGIN CERTIFICATE") ||
      strstr(AQUASENSE_MQTT_CA_CERT, "REPLACE WITH")) {
    Serial.println("[MQTT] Configure username, password, and broker CA in mqtt_secrets.h");
    return;
  }
  if (!isTimeSynced()) {
    Serial.println("[MQTT] NTP not synced yet; TLS certificate validation may fail until time syncs");
  }
  IPAddress resolvedIp;
  if (!WiFi.hostByName(AQUASENSE_MQTT_HOST, resolvedIp)) {
    Serial.printf("[MQTT] DNS resolution failed for %s\n", AQUASENSE_MQTT_HOST);
    return;
  }
  String clientId = "Aquasense-" + provisionedDeviceId.substring(0, 8);
  Serial.printf("[MQTT] Connecting to %s (%s):%d\n",
                AQUASENSE_MQTT_HOST, resolvedIp.toString().c_str(), AQUASENSE_MQTT_PORT);
  if (mqttClient.connect(clientId.c_str(), AQUASENSE_MQTT_USERNAME, AQUASENSE_MQTT_PASSWORD)) {
    Serial.println("[MQTT] TLS connection established");
  } else {
    const int state = mqttClient.state();
    Serial.printf("[MQTT] Connect failed, state=%d (%s)\n", state,
                  state == -2 ? "TCP/TLS connect failed" :
                  state == -1 ? "connection timeout" :
                  state == 4 ? "bad credentials" :
                  state == 5 ? "not authorized" : "broker/network error");
  }
}