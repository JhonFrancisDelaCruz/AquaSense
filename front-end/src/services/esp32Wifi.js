import { PermissionsAndroid, Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';
import { normalizeDeviceId, requireDeviceId } from './deviceScope';

const AP_SSID = process.env.EXPO_PUBLIC_AQUASENSE_AP_SSID || 'AquaSense-ESP32';
const AP_PASSWORD = process.env.EXPO_PUBLIC_AQUASENSE_AP_PASSWORD || 'AquaSense#Offline26';
const AP_BASE_URL = 'http://192.168.4.1';
const DEVICE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let nativeWifiModule;

function getNativeWifiModule() {
  if (Platform.OS !== 'android') {
    throw new Error('Direct AquaSense Wi-Fi is currently supported on Android only.');
  }
  if (!nativeWifiModule) nativeWifiModule = requireNativeModule('AquasenseAdminCrypto');
  return nativeWifiModule;
}

async function requestNearbyWifiPermission() {
  if (Platform.OS !== 'android') return;
  const permission = Number(Platform.Version) >= 33
    ? 'android.permission.NEARBY_WIFI_DEVICES'
    : PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
  const result = await PermissionsAndroid.request(permission, {
    title: 'Connect to AquaSense',
    message: Number(Platform.Version) >= 33
      ? 'AquaSense needs Nearby Wi-Fi permission to connect directly to your ESP32.'
      : 'Android requires location permission to connect to a known nearby Wi-Fi device on this Android version. AquaSense does not use it to track your location.',
    buttonPositive: 'Allow',
    buttonNegative: 'Cancel',
  });
  if (result !== PermissionsAndroid.RESULTS.GRANTED) {
    throw new Error('Nearby Wi-Fi permission is required to connect directly to the AquaSense ESP32.');
  }
}

async function requestJson(path, timeoutMs = 5000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${AP_BASE_URL}${path}`, {
      method: 'GET',
      headers: { Accept: 'application/json', 'Cache-Control': 'no-cache' },
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload?.error || `ESP32 returned HTTP ${response.status}.`);
    }
    return payload;
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw new Error('The ESP32 did not respond in time. Check that AquaSense-ESP32 is connected.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function connectToAquaSenseWifi({ ssid = AP_SSID, password = AP_PASSWORD } = {}) {
  await requestNearbyWifiPermission();
  const native = getNativeWifiModule();
  await native.connectToWifi(ssid, password);
  try {
    const device = await requestJson('/api/v1/device', 7000);
    const deviceId = normalizeDeviceId(device?.device_id);
    if (!DEVICE_ID_RE.test(deviceId || '')) {
      throw new Error('The connected Wi-Fi network did not identify itself as a valid AquaSense ESP32.');
    }
    return { ...device, device_id: deviceId, ap_ssid: device.ap_ssid || ssid };
  } catch (error) {
    await native.disconnectWifi().catch(() => {});
    throw error;
  }
}

export async function getAquaSenseSensorSettings({ deviceId } = {}) {
  const settings = await getAquaSenseWifiJson('/api/v1/sensor/settings', { deviceId });
  if (!Number.isInteger(settings?.muddy_adc)
      || !Number.isInteger(settings?.clear_adc)
      || settings.muddy_adc < 0
      || settings.muddy_adc > 4095
      || settings.clear_adc < 0
      || settings.clear_adc > 4095
      || settings.clear_adc - settings.muddy_adc < 50
      || settings.adc_higher_is_clearer !== true) {
    throw new Error('The ESP32 returned invalid or unsupported sensor threshold settings.');
  }
  return settings;
}

export async function saveAquaSenseSensorSettings({ muddyAdc, clearAdc, deviceId } = {}) {
  if (!Number.isInteger(muddyAdc) || !Number.isInteger(clearAdc) ||
      muddyAdc < 0 || muddyAdc > 4095 || clearAdc < 0 || clearAdc > 4095 ||
      clearAdc - muddyAdc < 50) {
    throw new Error('Set valid ADC thresholds with at least 50 counts between muddy and clear.');
  }
  if (!(await isAquaSenseWifiConnected())) {
    throw new Error('Connect to AquaSense-ESP32 Wi-Fi before saving sensor settings.');
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const response = await fetch(`${AP_BASE_URL}/api/v1/sensor/settings`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `muddy_adc=${muddyAdc}&clear_adc=${clearAdc}`,
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok || payload?.success !== true) {
      throw new Error(payload?.message || payload?.error || 'The ESP32 could not save sensor settings.');
    }
    const saved = await getAquaSenseWifiJson('/api/v1/sensor/settings', { deviceId });
    if (saved?.muddy_adc !== muddyAdc || saved?.clear_adc !== clearAdc) {
      throw new Error('The ESP32 did not confirm the saved LED thresholds.');
    }
    return { muddyAdc, clearAdc };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The ESP32 did not respond while saving sensor settings.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function disconnectAquaSenseWifi() {
  if (Platform.OS !== 'android') return false;
  try {
    return await getNativeWifiModule().disconnectWifi();
  } catch {
    return false;
  }
}

export async function isAquaSenseWifiConnected() {
  if (Platform.OS !== 'android') return false;
  try {
    return Boolean(await getNativeWifiModule().isWifiConnected());
  } catch {
    return false;
  }
}

export async function getAquaSenseWifiJson(path, { deviceId, timeoutMs = 5000 } = {}) {
  if (typeof path !== 'string' || !path.startsWith('/api/v1/')) {
    throw new Error('Invalid AquaSense local API path.');
  }
  const payload = await requestJson(path, timeoutMs);
  if (deviceId && payload?.device_id) {
    const expected = requireDeviceId(deviceId);
    if (normalizeDeviceId(payload.device_id) !== expected) {
      throw new Error('The ESP32 response belongs to a different registered device.');
    }
  }
  return payload;
}

export const AQUASENSE_AP_SSID = AP_SSID;
export const AQUASENSE_AP_BASE_URL = AP_BASE_URL;

export async function sendAquaSenseCycleAction(action, operationId, { deviceId } = {}) {
  const allowed = ['start', 'complete', 'cancel'];
  if (!allowed.includes(action)) throw new Error('Unsupported filtration cycle action.');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(operationId || '')) {
    throw new Error('A valid cycle operation ID is required.');
  }
  if (!(await isAquaSenseWifiConnected())) {
    throw new Error('Connect to AquaSense-ESP32 Wi-Fi before changing an offline filtration cycle.');
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(`${AP_BASE_URL}/api/v1/cycles/action`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cache-Control': 'no-cache',
      },
      body: `action=${encodeURIComponent(action)}&operation_id=${encodeURIComponent(operationId)}`,
      signal: controller.signal,
    });
    const payload = await response.json();
    if (!response.ok || payload?.success !== true || payload?.operation_id !== operationId) {
      const reason = payload?.error === 'cycle_already_active'
        ? 'A filtration cycle is already active on the ESP32.'
        : payload?.error === 'no_active_cycle'
          ? 'There is no active filtration cycle to update.'
          : payload?.error || `ESP32 returned HTTP ${response.status}.`;
      throw new Error(reason);
    }
    if (deviceId && payload.device_id && normalizeDeviceId(payload.device_id) !== requireDeviceId(deviceId)) {
      throw new Error('The cycle response belongs to a different AquaSense device.');
    }
    return { operationId, ...payload };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('The ESP32 did not confirm the filtration cycle action in time.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

export async function withAquaSenseCloudNetwork(task) {
  if (typeof task !== 'function') throw new Error('A cloud task is required.');
  if (!(await isAquaSenseWifiConnected())) return task();

  const native = getNativeWifiModule();
  const released = await native.bindToDefaultNetwork();
  if (!released) throw new Error('Android could not temporarily route cloud synchronization through the internet network.');

  try {
    return await task();
  } finally {
    if (await native.isWifiConnected()) {
      const restored = await native.bindToAquaSenseNetwork();
      if (!restored) {
        throw new Error('Cloud synchronization finished, but the direct AquaSense Wi-Fi route could not be restored. Reconnect Offline Mode.');
      }
    }
  }
}
