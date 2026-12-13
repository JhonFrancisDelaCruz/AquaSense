import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  connectToAquaSenseWifi,
  disconnectAquaSenseWifi,
  probeAquaSenseDevice,
} from './esp32Wifi';
import {
  createRequestEpoch,
  findAssignedDevice,
  normalizeDeviceId,
} from './deviceScope';

/**
 * @typedef {Object} DeviceContextValue
 * @property {Array<any>} devices
 * @property {any|null} activeDevice
 * @property {string} activeDeviceId
 * @property {boolean} isOwner
 * @property {boolean} loading
 * @property {string} error
 * @property {() => Promise<Array<any>>} loadDevices
 * @property {() => Promise<any>} connectLocalDevice
 * @property {() => Promise<void>} clearActiveDevice
 * @property {() => Promise<void>} refreshSelectedDevice
 */

/** @type {import('react').Context<DeviceContextValue|null>} */
const DeviceContext = createContext(null);
const ACTIVE_DEVICE_KEY = 'aquasense.activeDeviceId.v2';
const LEGACY_ACTIVE_DEVICE_KEY = 'aquasense.activeDeviceId';
const LOCAL_DEVICE_DATA_KEY = 'aquasense.localDevice.v1';

export function DeviceProvider({ children }) {
  const [devices, setDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const requestEpoch = useRef(createRequestEpoch());
  const activeDeviceIdRef = useRef('');
  const devicesRef = useRef(devices);
  const loadPendingRef = useRef(false);

  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);

  const saveLocalDevice = useCallback(async (physicalDevice) => {
    const deviceId = normalizeDeviceId(physicalDevice?.device_id);
    if (!deviceId) throw new Error('The ESP32 did not provide a valid device ID.');
    const localDevice = {
      id: deviceId,
      device_name: physicalDevice?.name || 'AquaSense ESP32',
      ap_ssid: physicalDevice?.ap_ssid || 'AquaSense-ESP32',
      ap_ip: physicalDevice?.ap_ip || '192.168.4.1',
      is_online: true,
      last_seen: new Date().toISOString(),
      connection_type: 'direct_wifi',
    };
    await AsyncStorage.setItem(LOCAL_DEVICE_DATA_KEY, JSON.stringify(localDevice));
    await AsyncStorage.setItem(ACTIVE_DEVICE_KEY, deviceId);
    const rows = [localDevice];
    devicesRef.current = rows;
    setDevices(rows);
    activeDeviceIdRef.current = deviceId;
    setActiveDeviceId(deviceId);
    setError('');
    return localDevice;
  }, []);

  const loadDevices = useCallback(async () => {
    if (loadPendingRef.current) return devicesRef.current;
    loadPendingRef.current = true;
    const requestId = requestEpoch.current.begin();
    try {
      let localDevice = null;
      try {
        const saved = await AsyncStorage.getItem(LOCAL_DEVICE_DATA_KEY);
        localDevice = saved ? JSON.parse(saved) : null;
      } catch (storageError) {
        if (requestEpoch.current.isCurrent(requestId)) {
          setError('Saved device could not be loaded: ' + (storageError?.message || 'storage error'));
        }
      }

      const localId = normalizeDeviceId(localDevice?.id);
      if (localId && requestEpoch.current.isCurrent(requestId)) {
        const rows = [{ ...localDevice, id: localId, device_name: localDevice.device_name || 'AquaSense ESP32' }];
        devicesRef.current = rows;
        setDevices(rows);
        activeDeviceIdRef.current = localId;
        setActiveDeviceId(localId);
        setError('');
        setLoading(false);
        return rows;
      }

      // If no device is saved locally yet, probe the ESP32 AP directly in case
      // the phone is already connected to AquaSense-ESP32 Wi-Fi.
      try {
        const physicalDevice = await probeAquaSenseDevice(2500);
        if (requestEpoch.current.isCurrent(requestId)) {
          const savedDevice = await saveLocalDevice(physicalDevice);
          setLoading(false);
          return [savedDevice];
        }
      } catch {
        // ESP32 AP is not reachable yet; stay on the monitoring UI without blocking.
      }

      if (requestEpoch.current.isCurrent(requestId)) {
        devicesRef.current = [];
        setDevices([]);
        activeDeviceIdRef.current = '';
        setActiveDeviceId('');
        setLoading(false);
      }
      return [];
    } finally {
      loadPendingRef.current = false;
    }
  }, [saveLocalDevice]);

  const connectLocalDevice = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const physicalDevice = await connectToAquaSenseWifi();
      const localDevice = await saveLocalDevice(physicalDevice);
      setLoading(false);
      return localDevice;
    } catch (connectError) {
      await disconnectAquaSenseWifi().catch(() => {});
      setLoading(false);
      setError(connectError?.message || 'Could not connect to the AquaSense ESP32.');
      throw connectError;
    }
  }, [saveLocalDevice]);

  const clearActiveDevice = useCallback(async () => {
    requestEpoch.current.invalidate();
    activeDeviceIdRef.current = '';
    setActiveDeviceId('');
    devicesRef.current = [];
    setDevices([]);
    await AsyncStorage.removeItem(ACTIVE_DEVICE_KEY);
    await AsyncStorage.removeItem(LEGACY_ACTIVE_DEVICE_KEY);
    await AsyncStorage.removeItem(LOCAL_DEVICE_DATA_KEY);
  }, []);

  const refreshSelectedDevice = useCallback(async () => {
    await loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    void loadDevices();
  }, [loadDevices]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadDevices();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [loadDevices]);

  const activeDevice = useMemo(
    () => findAssignedDevice(devices, activeDeviceId),
    [devices, activeDeviceId],
  );
  const isOwner = Boolean(activeDevice);

  const value = useMemo(() => ({
    devices,
    activeDevice,
    activeDeviceId,
    isOwner,
    loading,
    error,
    loadDevices,
    connectLocalDevice,
    clearActiveDevice,
    refreshSelectedDevice,
  }), [
    devices,
    activeDevice,
    activeDeviceId,
    isOwner,
    loading,
    error,
    loadDevices,
    connectLocalDevice,
    clearActiveDevice,
    refreshSelectedDevice,
  ]);

  return <DeviceContext.Provider value={value}>{children}</DeviceContext.Provider>;
}

export function useDevice() {
  const value = useContext(DeviceContext);
  if (!value) throw new Error('useDevice must be used inside DeviceProvider.');
  return value;
}
