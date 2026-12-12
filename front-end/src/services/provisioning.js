import { PermissionsAndroid, Platform } from 'react-native';
import {
  clearCurrentCachedAdminAuthorization,
  makeAdminSessionAuthorization,
  makeCycleAuthorization,
} from './adminBleAuthorization';
import { normalizeDeviceId, requireDeviceId } from './deviceScope';

export const STEPS = [
  'Connecting to ESP32 via Bluetooth',
  'Sending Wi-Fi credentials',
  'Connecting ESP32 to Wi-Fi',
  'Verifying internet connection',
  'Configuration successful',
];

export const BLE_SERVICE = '7a8e0001-4d3b-4c2a-9f61-425541515345';
export const BLE_SSID = '7a8e0002-4d3b-4c2a-9f61-425541515345';
export const BLE_PASSWORD = '7a8e0003-4d3b-4c2a-9f61-425541515345';
export const BLE_COMMAND = '7a8e0004-4d3b-4c2a-9f61-425541515345';
export const BLE_STATUS = '7a8e0005-4d3b-4c2a-9f61-425541515345';
export const BLE_TURBIDITY = '7a8e0006-4d3b-4c2a-9f61-425541515345';
export const BLE_CYCLE = '7a8e0007-4d3b-4c2a-9f61-425541515345';
export const BLE_MODE = '7a8e0008-4d3b-4c2a-9f61-425541515345';
export const BLE_ADMIN_CHALLENGE = '7a8e0009-4d3b-4c2a-9f61-425541515345';
export const BLE_ADMIN_AUTH = '7a8e000a-4d3b-4c2a-9f61-425541515345';
export const BLE_DEVICE_ID = '7a8e000b-4d3b-4c2a-9f61-425541515345';

const REQUIRED_PROVISIONING_CHARS = [BLE_SSID, BLE_PASSWORD, BLE_COMMAND, BLE_STATUS, BLE_DEVICE_ID];
const DEFAULT_ATT_MTU = 23;
const REQUESTED_ATT_MTU = 247;
const MAX_GATT_ATTRIBUTE_BYTES = 512;
const SCAN_TIMEOUT_MS = 4000;
const SCAN_QUIET_MS = 500;
const DISCOVERY_CACHE_TTL_MS = 20000;
const CONNECT_TIMEOUT_MS = 15000;

let bleInstance = null;
let bleNitroModule = null;
let connectedId = null;
let connectedDeviceName = '';
let connectionEpoch = 0;
let negotiatedMtu = DEFAULT_ATT_MTU;
let discoveredCharacteristics = [];
let connectPromise = null;
let cycleActionPromise = null;
const recentlyDiscoveredDevices = new Map();

const disconnectListeners = new Set();
const statusListeners = new Set();
let sharedStatusSub = null;
let sharedStatusSubPromise = null;

export const bytes = (value) => Array.from(unescape(encodeURIComponent(value)), (character) => character.charCodeAt(0));
export const text = (value) => {
  const arr = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  let end = arr.length;
  while (end > 0 && arr[end - 1] === 0) end--;
  const slice = end === arr.length ? arr : arr.subarray(0, end);
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8').decode(slice);
    } catch {
      // Fallback to ASCII char decoding below.
    }
  }
  let out = '';
  for (let i = 0; i < slice.length; i++) out += String.fromCharCode(slice[i]);
  return out;
};

function formatRawBytes(value) {
  const arr = value instanceof Uint8Array ? value : new Uint8Array(value || []);
  const hex = [];
  const dec = [];
  for (let i = 0; i < arr.length; i++) {
    hex.push(arr[i].toString(16).toUpperCase().padStart(2, '0'));
    dec.push(String(arr[i]));
  }
  return { hex: hex.join(' '), dec: dec.join(' ') };
}
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const cancelledError = () => Object.assign(new Error('Cancelled'), { code: 'CANCELLED' });

function withTimeout(promise, ms, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function formatBleError(error, fallback = 'Bluetooth operation failed.') {
  if (!error) return fallback;
  if (error.code === 'CANCELLED') return 'Cancelled';
  const raw = String(error.message || '').trim();
  if (/unauthorized|permission/i.test(raw)) {
    return 'Bluetooth permission is required. Enable Nearby devices and Location permissions in Android Settings.';
  }
  if (/powered\s*off|bluetooth.*off|disabled/i.test(raw)) {
    return 'Bluetooth is turned off. Enable Bluetooth on your phone and try again.';
  }
  if (/not connected/i.test(raw)) {
    return 'ESP32-S3 is not connected over Bluetooth.';
  }
  if (/timeout|timed out/i.test(raw)) {
    return raw;
  }
  return raw || fallback;
}

export async function getBle() {
  if (!bleInstance) {
    bleNitroModule = await import('react-native-ble-nitro');
    bleInstance = bleNitroModule.BleNitro.instance();
  }
  return bleInstance;
}

export function subscribeBleAdapterState(listener) {
  if (!bleInstance) {
    throw new Error('Bluetooth must be initialized by a user-initiated BLE operation first.');
  }
  return bleInstance.subscribeToStateChange(listener, true);
}

export function getNegotiatedMtu() {
  return getConnectedDeviceId() ? negotiatedMtu : DEFAULT_ATT_MTU;
}

export function getMaxBlePayloadBytes() {
  return Math.max(20, getNegotiatedMtu() - 3);
}

export async function ensureBlePermissions() {
  if (Platform.OS !== 'android') return;
  const api = Number(Platform.Version);
  const permissions = api >= 31
    ? [
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ]
    : [PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION];
  const granted = await PermissionsAndroid.requestMultiple(permissions);
  const denied = permissions.some((permission) => granted[permission] !== PermissionsAndroid.RESULTS.GRANTED);
  if (denied) {
    const neverAskAgain = permissions.some((permission) => granted[permission] === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN);
    throw new Error(
      neverAskAgain
        ? 'Bluetooth permission was permanently denied. Enable Nearby devices and Location permissions in Android Settings.'
        : 'Bluetooth permission was denied. Allow Nearby devices and Location permissions and try again.'
    );
  }
}

function clearConnectionState() {
  connectedId = null;
  connectedDeviceName = '';
  negotiatedMtu = DEFAULT_ATT_MTU;
  discoveredCharacteristics = [];
  sharedStatusSub = null;
  sharedStatusSubPromise = null;
  statusListeners.clear();
}

export function getConnectedDeviceId() {
  if (!bleInstance || !connectedId) return null;
  if (!bleInstance.isConnected(connectedId)) {
    clearConnectionState();
    return null;
  }
  return connectedId;
}

export function getConnectedDeviceName() {
  return getConnectedDeviceId() ? connectedDeviceName : '';
}

function matchesAquaSenseDevice(device) {
  if (!device || typeof device !== 'object') return false;
  const serviceTarget = BLE_SERVICE.toLowerCase();
  const normalizedName = String(device.name || '').trim().toLowerCase();
  return normalizedName === 'aquasense-esp32' ||
    /aquasense|aqua/i.test(normalizedName) ||
    device.serviceUUIDs?.some((uuid) => uuid.toLowerCase() === serviceTarget);
}

export async function scanForAquaSenseDevices(isCancelled = () => false) {
  await ensureBlePermissions();
  const ble = await getBle();
  const bleState = ble.state();
  if (bleState === 'Unsupported') {
    throw new Error('This device does not support Bluetooth Low Energy.');
  }
  if (bleState === 'Unauthorized') {
    throw new Error('Bluetooth permission was denied. Enable Nearby devices in Android Settings.');
  }
  if (bleState !== 'PoweredOn') {
    throw new Error('Turn on Bluetooth and allow nearby-device permission.');
  }
  try {
    ble.stopScan();
  } catch {
    // Ignore if no scan was active.
  }

  const scanMode = bleNitroModule?.AndroidScanMode?.LowLatency;
  return new Promise((resolve, reject) => {
    let done = false;
    const found = new Map();
    let quietTimer = null;
    const cleanup = () => {
      clearTimeout(timeout);
      clearTimeout(quietTimer);
      clearInterval(poll);
      try {
        ble.stopScan();
      } catch {
        // Ignore stopScan errors during cleanup.
      }
    };
    const finish = (error) => {
      if (done) return;
      done = true;
      cleanup();
      if (error) reject(error);
      else resolve([...found.values()]);
    };
    const poll = setInterval(() => {
      if (isCancelled()) finish(cancelledError());
    }, 200);
    const timeout = setTimeout(() => {
      if (found.size) finish();
      else finish(new Error('No AquaSense device found. Keep the ESP32 powered on and nearby, then try again.'));
    }, SCAN_TIMEOUT_MS);

    recentlyDiscoveredDevices.clear();
    try {
      ble.startScan(
        {
          allowDuplicates: false,
          ...(scanMode ? { androidScanMode: scanMode } : {}),
        },
        (device) => {
          if (done || !device?.id || !matchesAquaSenseDevice(device)) return;
          const discovered = { id: device.id, name: device.name || 'Aquasense-ESP32' };
          found.set(device.id, discovered);
          recentlyDiscoveredDevices.set(device.id, { device: discovered, discoveredAt: Date.now() });
          clearTimeout(quietTimer);
          quietTimer = setTimeout(() => finish(), SCAN_QUIET_MS);
        },
        (error) => finish(new Error(formatBleError(error, 'Bluetooth scan failed.'))),
      );
    } catch (error) {
      finish(new Error(formatBleError(error, 'Could not start Bluetooth scan.')));
    }
  });
}

export function isBleConnected() {
  return Boolean(getConnectedDeviceId());
}

export function subscribeBleDisconnect(listener) {
  disconnectListeners.add(listener);
  return () => {
    disconnectListeners.delete(listener);
  };
}

function notifyDisconnectListeners(deviceId, interrupted, error) {
  for (const listener of [...disconnectListeners]) {
    try {
      listener(deviceId, interrupted, error);
    } catch {
      // Keep other listeners working if one throws.
    }
  }
}

export async function connectDevice(isCancelled = () => false, targetDeviceId = null) {
  const existing = getConnectedDeviceId();
  if (existing) {
    if (targetDeviceId && existing !== targetDeviceId) {
      throw new Error('Disconnect from the current ESP32 before connecting to the selected device.');
    }
    return existing;
  }

  if (connectPromise) {
    const id = await connectPromise;
    if (targetDeviceId && id !== targetDeviceId) {
      throw new Error('A different ESP32 connection is already in progress.');
    }
    return id;
  }

  connectPromise = (async () => {
    await ensureBlePermissions();
    const ble = await getBle();
    const bleState = ble.state();
    if (bleState === 'Unsupported') {
      throw new Error('This device does not support Bluetooth Low Energy.');
    }
    if (bleState === 'Unauthorized') {
      throw new Error('Bluetooth permission was denied. Enable Nearby devices in Android Settings.');
    }
    if (bleState !== 'PoweredOn') {
      throw new Error('Turn on Bluetooth and allow nearby-device permission.');
    }

    try {
      ble.stopScan();
    } catch {
      // Ignore if no scan was active.
    }

    const serviceTarget = BLE_SERVICE.toLowerCase();
    const scanMode = bleNitroModule?.AndroidScanMode?.LowLatency;

    const cachedDiscovery = targetDeviceId
      ? recentlyDiscoveredDevices.get(targetDeviceId)
      : [...recentlyDiscoveredDevices.values()][0];
    let found = cachedDiscovery && Date.now() - cachedDiscovery.discoveredAt <= DISCOVERY_CACHE_TTL_MS
      ? cachedDiscovery.device
      : null;
    if (found) {
      console.log(`[BLE] Reusing recent discovery: ${found.name} (${found.id})`);
    } else {
      found = await new Promise((resolve, reject) => {
        let done = false;
        const cleanup = () => {
          clearTimeout(timeout);
          clearInterval(poll);
          try {
            ble.stopScan();
          } catch {
            // Ignore stopScan errors during cleanup.
          }
        };
  
        const poll = setInterval(() => {
          if (isCancelled() && !done) {
            done = true;
            cleanup();
            reject(cancelledError());
          }
        }, 200);
  
        const timeout = setTimeout(() => {
          if (!done) {
            done = true;
            cleanup();
            reject(new Error(targetDeviceId
              ? 'The selected AquaSense device is no longer nearby. Scan again and retry.'
              : 'Aquasense-ESP32 not found. Keep it powered on, nearby, and with Location enabled on older Android devices.'));
          }
        }, SCAN_TIMEOUT_MS);
  
        try {
          ble.startScan(
            {
              allowDuplicates: false,
              ...(scanMode ? { androidScanMode: scanMode } : {}),
            },
            (device) => {
              // BLE scan callbacks can occasionally deliver a null/empty result on Android.
              // Ignore malformed callbacks instead of dereferencing device.id.
              if (done || !device?.id) return;
              if (done || !device?.id) return;
              if (targetDeviceId ? device.id === targetDeviceId : matchesAquaSenseDevice(device)) {
                done = true;
                cleanup();
                console.log(`[BLE] Device discovered: ${device.name || 'Aquasense-ESP32'} (${device.id})`);
                resolve(device);
              }
            },
            (error) => {
              if (!done) {
                done = true;
                cleanup();
                reject(new Error(formatBleError(error, 'Bluetooth scan failed.')));
              }
            },
          );
        } catch (e) {
          if (!done) {
            done = true;
            cleanup();
            reject(new Error(formatBleError(e, 'Could not start Bluetooth scan.')));
          }
        }
      });
    }

    if (isCancelled()) throw cancelledError();

    const epoch = ++connectionEpoch;
    let id;
    try {
      id = await withTimeout(
        ble.connect(found.id, (deviceId, interrupted, error) => {
          if (epoch !== connectionEpoch) return;
          console.log(`[BLE] Disconnected: ${deviceId} (interrupted=${Boolean(interrupted)})`);
          if (connectedId === deviceId) {
            clearConnectionState();
          }
          notifyDisconnectListeners(deviceId, interrupted, error);
        }),
        CONNECT_TIMEOUT_MS,
        'Timed out connecting to Aquasense-ESP32. Move closer and try again.'
      );
      console.log(`[BLE] Connected: ${id}`);
    } catch (e) {
      await ble.disconnect(found.id).catch(() => {});
      throw new Error(formatBleError(e, 'Could not connect to Aquasense-ESP32.'));
    }

    if (isCancelled()) {
      await ble.disconnect(id).catch(() => {});
      throw cancelledError();
    }

    connectedId = id;
    connectedDeviceName = found.name || 'Aquasense-ESP32';
    negotiatedMtu = DEFAULT_ATT_MTU;

    // Request larger ATT MTU on Android, but never assume 247 always succeeds.
    if (Platform.OS === 'android') {
      try {
        const mtu = ble.requestMTU(id, REQUESTED_ATT_MTU);
        if (Number.isFinite(mtu) && mtu >= DEFAULT_ATT_MTU) {
          negotiatedMtu = mtu;
        }
      } catch {
        negotiatedMtu = DEFAULT_ATT_MTU;
      }
    }

    let servicesWithChars;
    try {
      servicesWithChars = await ble.getServicesWithCharacteristics(id);
      console.log(`[BLE] Services discovered: ${servicesWithChars.length}`);
    } catch (e) {
      await ble.disconnect(id).catch(() => {});
      clearConnectionState();
      throw new Error(formatBleError(e, 'Failed to discover Bluetooth services on ESP32-S3.'));
    }

    if (isCancelled()) {
      await ble.disconnect(id).catch(() => {});
      clearConnectionState();
      throw cancelledError();
    }

    const targetService = servicesWithChars.find((svc) => svc.uuid.toLowerCase() === serviceTarget);
    if (!targetService) {
      await ble.disconnect(id).catch(() => {});
      clearConnectionState();
      throw new Error('This ESP32 firmware does not expose the Aquasense BLE service. Update its firmware.');
    }

    discoveredCharacteristics = targetService.characteristics.map((uuid) => uuid.toLowerCase());
    console.log(`[BLE] Characteristics discovered: ${discoveredCharacteristics.length}`);
    const missing = REQUIRED_PROVISIONING_CHARS.filter((uuid) => !discoveredCharacteristics.includes(uuid.toLowerCase()));
    if (missing.length > 0) {
      await ble.disconnect(id).catch(() => {});
      clearConnectionState();
      throw new Error('ESP32 BLE service is missing required characteristics. Flash the updated firmware.');
    }

    return id;
  })();

  try {
    return await connectPromise;
  } finally {
    connectPromise = null;
  }
}

export async function disconnectDevice() {
  if (!bleInstance) {
    clearConnectionState();
    return;
  }
  const ble = bleInstance;
  try {
    ble.stopScan();
  } catch {
    // Ignore stopScan errors.
  }
  const id = connectedId;
  connectionEpoch++;
  clearConnectionState();
  if (id && ble.isConnected(id)) {
    await ble.disconnect(id).catch(() => {});
  }
}

export async function getAvailableCharacteristics() {
  const id = getConnectedDeviceId();
  if (!id) return [];
  if (discoveredCharacteristics.length > 0) {
    return [...discoveredCharacteristics];
  }
  const ble = await getBle();
  discoveredCharacteristics = ble.getCharacteristics(id, BLE_SERVICE).map((uuid) => uuid.toLowerCase());
  return [...discoveredCharacteristics];
}

export async function readBleCharacteristic(characteristicUuid) {
  const id = getConnectedDeviceId();
  if (!id) throw new Error('ESP32 is not connected over Bluetooth.');
  const ble = await getBle();
  const raw = await ble.readCharacteristic(id, BLE_SERVICE, characteristicUuid);
  return text(raw);
}

export async function verifyBleDeviceIdentity(deviceId) {
  const expectedDeviceId = requireDeviceId(deviceId);
  const characteristics = await getAvailableCharacteristics();
  if (!characteristics.includes(BLE_DEVICE_ID.toLowerCase())) {
    throw new Error('ESP32 firmware does not expose its registered device identity. Update firmware before using BLE with multiple devices.');
  }
  const reportedDeviceId = normalizeDeviceId(await readBleCharacteristic(BLE_DEVICE_ID));
  if (!reportedDeviceId || reportedDeviceId !== expectedDeviceId) {
    throw new Error('The connected ESP32 does not match the selected device.');
  }
  return expectedDeviceId;
}

export async function verifyAuthenticatedBlePairing(timeoutMs = 120000) {
  const characteristics = await getAvailableCharacteristics();
  if (!characteristics.includes(BLE_ADMIN_AUTH.toLowerCase())) {
    throw new Error('The ESP32 firmware does not expose authenticated pairing. Update the device firmware before claiming it.');
  }
  // Reading this authenticated characteristic invokes the phone's secure BLE pairing prompt.
  await withTimeout(
    readBleCharacteristic(BLE_ADMIN_AUTH),
    timeoutMs,
    'Bluetooth pairing timed out. Reconnect to generate a new device passkey.',
  );
}

export async function sendDeviceClaimChallenge(claimId, challenge, bleSessionChallenge) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(claimId) ||
      !/^[0-9a-f]{64}$/i.test(challenge) ||
      !/^[0-9a-f]{32}$/i.test(bleSessionChallenge)) {
    throw new Error('The server returned an invalid device verification challenge.');
  }
  try {
    await writeBleAdminAuthorization(
      `CLAIM_CHALLENGE|${claimId.toLowerCase()}|${challenge.toLowerCase()}|${bleSessionChallenge.toLowerCase()}`,
      ['CLAIM_PENDING', `CLAIM_OK|${claimId.toLowerCase()}`],
    );
  } catch (error) {
    if (String(error?.authorizationResponse || '').startsWith('CLAIM_FAIL|')) {
      throw new Error('The active Bluetooth pairing session expired. Reconnect and generate a new pairing code.');
    }
    throw error;
  }
}

export async function waitForDeviceClaimVerification(
  claimId,
  { isCancelled = () => false, timeoutMs = 120000 } = {},
) {
  const expectedResponse = `CLAIM_OK|${claimId.toLowerCase()}`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isCancelled()) throw cancelledError();
    const response = await readBleCharacteristic(BLE_ADMIN_AUTH);
    if (response === expectedResponse) return true;
    if (response.startsWith('CLAIM_FAIL|')) {
      throw new Error('The ESP32 could not verify the device claim with AquaSense. Check its internet connection and try again.');
    }
    await delay(Math.min(750, Math.max(0, deadline - Date.now())));
  }
  throw new Error('Device verification expired. Reconnect and generate a new pairing code.');
}

export async function subscribeBleCharacteristic(characteristicUuid, onMessage) {
  const id = getConnectedDeviceId();
  if (!id) throw new Error('ESP32 is not connected over Bluetooth.');
  if (characteristicUuid.toLowerCase() === BLE_STATUS.toLowerCase()) {
    return subscribeBleStatus(onMessage);
  }
  const ble = await getBle();
  const isTurbidity = characteristicUuid.toLowerCase() === BLE_TURBIDITY.toLowerCase();
  const sub = await ble.subscribeToCharacteristic(id, BLE_SERVICE, characteristicUuid, (_uuid, value) => {
    const decoded = text(value);
    if (isTurbidity) {
      const { hex, dec } = formatRawBytes(value);
      console.log(`[BLE] Raw notification bytes (HEX): ${hex}`);
      console.log(`[BLE] Raw notification bytes (DEC): ${dec}`);
      console.log(`[BLE] Decoded notification: ${decoded}`);
    }
    onMessage(decoded);
  });
  if (isTurbidity) {
    console.log('[BLE] TURBIDITY subscription successful');
  }
  return sub;
}

/**
 * Multiplexes BLE_STATUS notifications so live monitoring, Wi-Fi provisioning,
 * and filtration cycle acknowledgments never overwrite or unsubscribe each other.
 */
export async function subscribeBleStatus(listener) {
  const id = getConnectedDeviceId();
  if (!id) throw new Error('ESP32 is not connected over Bluetooth.');
  const ble = await getBle();

  if (!sharedStatusSub) {
    if (!sharedStatusSubPromise) {
      sharedStatusSubPromise = ble
        .subscribeToCharacteristic(id, BLE_SERVICE, BLE_STATUS, (_uuid, value) => {
          const message = text(value);
          for (const cb of [...statusListeners]) {
            try {
              cb(message);
            } catch {
              // Keep other listeners running if one throws.
            }
          }
        })
        .then((sub) => {
          sharedStatusSub = sub;
          console.log('[BLE] STATUS subscription successful');
          return sub;
        })
        .finally(() => {
          sharedStatusSubPromise = null;
        });
    }
    await sharedStatusSubPromise;
  }

  statusListeners.add(listener);
  return {
    remove: async () => {
      statusListeners.delete(listener);
      if (statusListeners.size === 0 && sharedStatusSub) {
        const sub = sharedStatusSub;
        sharedStatusSub = null;
        await sub.remove().catch(() => {});
      }
    },
  };
}

export async function writeBleCharacteristic(characteristicUuid, value, withResponse = true) {
  const id = getConnectedDeviceId();
  if (!id) throw new Error('ESP32 is not connected over Bluetooth.');
  const payload = Array.isArray(value) ? value : bytes(String(value));
  if (payload.length > MAX_GATT_ATTRIBUTE_BYTES) {
    throw new Error(`BLE payload (${payload.length} bytes) exceeds GATT limit.`);
  }
  if (!withResponse && payload.length > getMaxBlePayloadBytes()) {
    throw new Error(`Unacknowledged BLE write (${payload.length} bytes) exceeds negotiated MTU payload (${getMaxBlePayloadBytes()} bytes).`);
  }
  const ble = await getBle();
  return ble.writeCharacteristic(id, BLE_SERVICE, characteristicUuid, payload, withResponse);
}

export async function writeBleCommand(command, withResponse = true) {
  return writeBleCharacteristic(BLE_COMMAND, command, withResponse);
}

export async function clearBleAdminSession() {
  if (!isBleConnected()) return;
  await writeBleCommand('ADMIN_CLEAR');
}

async function writeBleAdminAuthorization(payload, expectedResponse) {
  const maxPayloadBytes = getMaxBlePayloadBytes();
  const chunkDataBytes = maxPayloadBytes - 6;
  if (chunkDataBytes < 1) {
    throw new Error('Bluetooth MTU is too small for secure device authorization.');
  }
  const chunkCount = Math.ceil(payload.length / chunkDataBytes);
  if (chunkCount > 255) {
    throw new Error('Device authorization exceeds the BLE transfer limit.');
  }
  for (let index = 0; index < chunkCount; index++) {
    const header = `~${index.toString(16).padStart(2, '0')}${chunkCount.toString(16).padStart(2, '0')}:`;
    const start = index * chunkDataBytes;
    await writeBleCharacteristic(
      BLE_ADMIN_AUTH,
      `${header}${payload.slice(start, start + chunkDataBytes)}`,
      true,
    );
  }
  const response = await readBleCharacteristic(BLE_ADMIN_AUTH);
  const allowedResponses = Array.isArray(expectedResponse) ? expectedResponse : [expectedResponse];
  if (!allowedResponses.includes(response)) {
    const error = new Error(`ESP32 did not authorize this device operation (${response || 'no response'}).`);
    error.authorizationResponse = response;
    throw error;
  }
}

async function sendAdminAuthorization(material, expectedResponse, deviceId) {
  if (material.trustUpdate) {
    await writeBleAdminAuthorization(material.trustUpdate, 'ADMIN_OK|TRUST_SYNC');
  }
  if (!material.authorization) {
    throw new Error('Current device policy does not grant this Owner account BLE control.');
  }
  try {
    await writeBleAdminAuthorization(material.authorization, expectedResponse);
  } catch (error) {
    if (/ADMIN_FAIL\|(CERT_EXPIRED|CERT_NOT_YET_VALID|REVOKED|CERT)$/.test(error?.authorizationResponse || '')) {
      await clearCurrentCachedAdminAuthorization(deviceId);
    }
    throw error;
  }
}

export async function authorizeBleAdminSession(deviceId) {
  await verifyBleDeviceIdentity(deviceId);
  const challenge = await readBleCharacteristic(BLE_ADMIN_CHALLENGE);
  const authorization = await makeAdminSessionAuthorization(challenge, deviceId);
  await sendAdminAuthorization(authorization, 'ADMIN_OK|SESSION', deviceId);
}

function mapProvisionFailureReason(reason) {
  switch (String(reason || '').trim()) {
    case 'SSID_OR_PASSWORD':
      return 'Invalid Wi-Fi SSID or password length.';
    case 'WIFI_TIMEOUT':
      return 'ESP32 could not connect to the Wi-Fi router within 45 seconds. Check the 2.4 GHz SSID, password, and router range.';
    case 'WIFI_OR_INTERNET':
      return 'Could not connect to Wi-Fi within 45 seconds. Check your 2.4 GHz credentials and router range.';
    case 'SERVER_CONFIG':
      return 'ESP32 Supabase URL configuration is invalid.';
    case 'SAVE':
      return 'ESP32 could not save the Wi-Fi credentials to flash storage.';
    default:
      return reason ? `Wi-Fi setup failed (${reason}).` : 'Wi-Fi connection failed.';
  }
}

export async function provisionWifi({ ssid, password }, { onStep, isCancelled, isOwner = false, deviceId }) {
  if (!isOwner) throw new Error('Verified Owner access is required to configure device Wi-Fi.');
  const scopedDeviceId = requireDeviceId(deviceId);
  const trimmedSsid = ssid.trim();
  const ssidBytes = bytes(trimmedSsid);
  const passwordBytes = bytes(password);
  if (!ssidBytes.length || ssidBytes.length > 32 || passwordBytes.length > 63) {
    throw new Error('SSID must be 1–32 bytes and password at most 63 bytes.');
  }
  const hadExistingConnection = isBleConnected();
  let statusSub;
  let disconnectSub;
  let provisioned = false;
  try {
    if (!getConnectedDeviceId()) {
      onStep(0);
      await connectDevice(isCancelled);
    }
    if (isCancelled()) throw cancelledError();

    await authorizeBleAdminSession(scopedDeviceId);
    onStep(1);
    if (isCancelled()) throw cancelledError();
    await writeBleCharacteristic(BLE_SSID, ssidBytes, true);
    console.log(`[BLE] SSID write successful (${ssidBytes.length} bytes)`);
    if (isCancelled()) throw cancelledError();
    await writeBleCharacteristic(BLE_PASSWORD, passwordBytes, true);
    console.log(`[BLE] Password write successful (${passwordBytes.length} bytes)`);

    if (isCancelled()) throw cancelledError();

    onStep(2);
    const outcome = await new Promise((resolve, reject) => {
      let settled = false;
      let wifiConnected = false;
      let timeout;
      let cancellationTimer;

      const finish = (value, failed = false) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        clearInterval(cancellationTimer);
        if (failed) reject(value);
        else resolve(value);
      };

      timeout = setTimeout(() => {
        if (wifiConnected) {
          finish({
            result: 'READY|NO_HTTPS',
            httpsVerified: false,
            cloudWarning: 'Wi-Fi connected, but verified HTTPS/Supabase is not reachable yet.',
          });
        } else {
          finish(new Error('The ESP32 did not confirm Wi-Fi connection within 45 seconds.'), true);
        }
      }, 45000);

      cancellationTimer = setInterval(() => {
        if (isCancelled()) finish(cancelledError(), true);
      }, 200);

      void (async () => {
        try {
          disconnectSub = subscribeBleDisconnect(() => {
            if (wifiConnected) {
              finish({
                result: 'WIFI_CONNECTED',
                httpsVerified: false,
                cloudWarning: 'Wi-Fi connected, but Bluetooth disconnected before internet verification finished.',
              });
            } else {
              finish(new Error('Bluetooth disconnected during Wi-Fi setup.'), true);
            }
          });

          statusSub = await subscribeBleStatus((message) => {
            console.log(`[WIFI] ESP32 connection status received: ${message}`);
            if (message === 'CONNECTING') {
              onStep(2);
            } else if (message === 'WIFI_CONNECTED') {
              wifiConnected = true;
              onStep(3);
            } else if (message === 'INTERNET_CHECKING') {
              wifiConnected = true;
              onStep(3);
            } else if (message === 'READY' || message === 'OK') {
              wifiConnected = true;
              onStep(3);
              finish({ result: message, httpsVerified: true, cloudWarning: '' });
            } else if (message === 'READY|NO_HTTPS' || message === 'WARN:HTTPS_UNAVAILABLE') {
              wifiConnected = true;
              onStep(3);
              finish({
                result: message,
                httpsVerified: false,
                cloudWarning: 'Wi-Fi connected, but verified HTTPS/Supabase is not reachable yet.',
              });
            } else if (message.startsWith('FAIL:')) {
              finish(new Error(mapProvisionFailureReason(message.slice(5))), true);
            } else if (message.startsWith('FAIL')) {
              finish(new Error('Wi-Fi connection failed.'), true);
            }
          });

          if (isCancelled()) return finish(cancelledError(), true);
          await writeBleCommand('CONNECT', true);
          console.log('[BLE] Provisioning command sent: CONNECT');
        } catch (error) {
          finish(new Error(formatBleError(error, 'Failed to send Wi-Fi setup command.')), true);
        }
      })();
    });

    await delay(250);
    onStep(4);
    provisioned = true;
    return {
      ssid: trimmedSsid,
      result: outcome.result,
      httpsVerified: outcome.httpsVerified,
      cloudWarning: outcome.cloudWarning,
    };
  } finally {
    if (disconnectSub) disconnectSub();
    if (statusSub) await statusSub.remove().catch(() => {});
    if (!provisioned && !hadExistingConnection) {
      await disconnectDevice().catch(() => {});
    }
  }
}

export function newOperationId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (token) => {
    const value = Math.floor(Math.random() * 16);
    return (token === 'x' ? value : (value & 0x3) | 0x8).toString(16);
  });
}

const CYCLE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function sendFiltrationCycleAction(action, cycleId = '', {
  isOwner = false,
  keepConnected = false,
  deviceId,
} = {}) {
  if (!isOwner) throw new Error('Verified Owner access is required to control filtration cycles.');
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!['start', 'complete', 'cancel'].includes(action)) throw new Error('Unknown filtration cycle action.');
  if (action !== 'start' && !cycleId) throw new Error('Select the active cycle first.');
  if (action !== 'start' && cycleId !== 'offline' && !CYCLE_ID_RE.test(cycleId)) {
    throw new Error('The selected filtration cycle ID is invalid.');
  }
  if (cycleActionPromise) {
    throw new Error('Another filtration cycle request is already in progress.');
  }

  cycleActionPromise = (async () => {
    const hadExistingConnection = isBleConnected();
    let statusSub;
    let disconnectSub;
    try {
      if (!getConnectedDeviceId()) await connectDevice();
      await verifyBleDeviceIdentity(scopedDeviceId);
      const operationId = newOperationId();
      const command = `CYCLE|${action}|${cycleId}|${operationId}`;

      const ack = await new Promise((resolve, reject) => {
        let settled = false;
        let timeout;

        const finish = (value, failed = false) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          if (failed) reject(value);
          else resolve(value);
        };

        timeout = setTimeout(
          () => finish(new Error('The ESP32 did not confirm the cycle action within 30 seconds.'), true),
          30000
        );

        void (async () => {
          try {
            disconnectSub = subscribeBleDisconnect(() => {
              finish(new Error('Bluetooth disconnected before the ESP32 confirmed the cycle action.'), true);
            });

            statusSub = await subscribeBleStatus((message) => {
              if (message === `CYCLE_OK|${action}`) {
                finish(message);
              } else if (message.startsWith('CYCLE_FAIL|')) {
                const reason = message.slice(11);
                const friendly = reason === 'ACTIVE'
                  ? 'A filtration cycle is already in progress on the ESP32.'
                  : reason === 'NO_ACTIVE'
                    ? 'No active filtration cycle was found on the ESP32.'
                    : reason === 'BUSY'
                      ? 'ESP32 is busy processing another cycle command. Try again.'
                      : `ESP32 cycle request failed (${reason}).`;
                finish(new Error(friendly), true);
              }
            });

            const challenge = await readBleCharacteristic(BLE_ADMIN_CHALLENGE);
            const authorization = await makeCycleAuthorization(command, challenge, scopedDeviceId);
            await sendAdminAuthorization(authorization, 'ADMIN_OK|CYCLE', scopedDeviceId);
            await writeBleCommand(command, true);
          } catch (error) {
            finish(new Error(formatBleError(error, 'Failed to send filtration cycle command.')), true);
          }
        })();
      });

      return { ack, operationId };
    } finally {
      if (disconnectSub) disconnectSub();
      if (statusSub) await statusSub.remove().catch(() => {});
      if (!keepConnected && !hadExistingConnection) {
        await disconnectDevice().catch(() => {});
      }
    }
  })();

  try {
    return await cycleActionPromise;
  } finally {
    cycleActionPromise = null;
  }
}
