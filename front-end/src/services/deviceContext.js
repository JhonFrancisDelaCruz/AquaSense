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
import { supabase } from './supabase';
import { connectToAquaSenseWifi, disconnectAquaSenseWifi } from './esp32Wifi';
import {
  clearVerifiedOfflineDevice,
  getVerifiedOfflineDevice,
  saveVerifiedOfflineDevice,
} from './offlineAccess';
import { isNetworkFetchError } from './networkErrors';
import {
  createRequestEpoch,
  findAssignedDevice,
  isCurrentUserScope,
  isValidAssignment,
  normalizeDeviceId,
} from './deviceScope';

/**
 * @typedef {Object} DeviceContextValue
 * @property {Array<any>} devices
 * @property {any|null} activeDevice
 * @property {string} activeDeviceId
 * @property {boolean} isOwner
 * @property {boolean} ownershipOffline
 * @property {boolean} loading
 * @property {string} loadedUserId
 * @property {'loading'|'confirmed'|'offline'|'unavailable'} assignmentStatus
 * @property {boolean} offlineModeEnabled
 * @property {boolean} offlineModeLoading
 * @property {string} offlineModeError
 * @property {string} error
 * @property {() => Promise<Array<any>>} loadDevices
 * @property {(deviceId: string) => Promise<any|null>} selectDevice
 * @property {(enabled: boolean) => Promise<void>} setOfflineModeEnabled
 * @property {() => Promise<void>} clearActiveDevice
 * @property {() => Promise<void>} refreshSelectedDevice
 */

/** @type {import('react').Context<DeviceContextValue|null>} */
const DeviceContext = createContext(null);
const ACTIVE_DEVICE_KEY = 'aquasense.activeDeviceId.v2';
const LEGACY_ACTIVE_DEVICE_KEY = 'aquasense.activeDeviceId';
const LOCAL_DEVICE_DATA_KEY = 'aquasense.localDevice.v1';
const LOCAL_SCOPE = 'local';
const LOCAL_OFFLINE_MODE_KEY = 'aquasense.offlineMode.local';
const EMPTY_DEVICE_LIST = [];

export function DeviceProvider({ children }) {
  // Direct ESP32 Wi-Fi mode does not require an account.
  const isOffline = true;
  const userId = '';
  const accessToken = '';
  const [devices, setDevices] = useState([]);
  const [activeDeviceId, setActiveDeviceId] = useState('');
  const [ownershipOffline, setOwnershipOffline] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadedUserId, setLoadedUserId] = useState('');
  const [assignmentStatus, setAssignmentStatus] = useState('unavailable');
  const [offlineModeState, setOfflineModeState] = useState({
    userId: '',
    enabled: false,
    loading: true,
    error: '',
  });
  const [error, setError] = useState('');
  const requestEpoch = useRef(createRequestEpoch());
  const activeDeviceIdRef = useRef('');
  const previousUserIdRef = useRef('');
  const devicesRef = useRef(devices);
  const offlineModeRequestRef = useRef(0);
  const offlineModeWriteRef = useRef(Promise.resolve());
  useEffect(() => {
    devicesRef.current = devices;
  }, [devices]);
  const loadPendingRef = useRef(false);
  const selectionPendingRef = useRef(false);
  const persistenceRef = useRef(Promise.resolve());
  const offlineModeKey = LOCAL_OFFLINE_MODE_KEY;

  useEffect(() => {
    let active = true;
    const requestId = offlineModeRequestRef.current + 1;
    offlineModeRequestRef.current = requestId;
    setOfflineModeState({ userId: LOCAL_SCOPE, enabled: true, loading: true, error: '' });
    void AsyncStorage.getItem(offlineModeKey)
      .then(() => {
        if (active && offlineModeRequestRef.current === requestId) {
          setOfflineModeState({
            userId: LOCAL_SCOPE,
            enabled: true,
            loading: false,
            error: '',
          });
        }
      })
      .catch((storageError) => {
        if (active && offlineModeRequestRef.current === requestId) {
          setOfflineModeState({
            userId: LOCAL_SCOPE,
            enabled: true,
            loading: false,
            error: `Offline Mode preference could not be loaded: ${storageError?.message || 'storage error'}`,
          });
        }
      });

    return () => { active = false; };
  }, [offlineModeKey, userId]);

  const setOfflineModeEnabled = useCallback(async () => {
    const nextEnabled = true;
    const requestId = offlineModeRequestRef.current + 1;
    offlineModeRequestRef.current = requestId;
    const operation = offlineModeWriteRef.current
      .catch(() => {})
      .then(() => AsyncStorage.setItem(offlineModeKey, nextEnabled ? 'true' : 'false'));
    offlineModeWriteRef.current = operation;
    try {
      await operation;
      if (offlineModeRequestRef.current === requestId) {
        setOfflineModeState({
          userId: LOCAL_SCOPE,
          enabled: nextEnabled,
          loading: false,
          error: '',
        });
      }
    } catch (storageError) {
      if (offlineModeRequestRef.current === requestId) {
        setOfflineModeState((current) => current.userId === LOCAL_SCOPE
          ? {
            ...current,
            loading: false,
            error: `Offline Mode preference could not be saved: ${storageError?.message || 'storage error'}`,
          }
          : current);
      }
      throw storageError;
    }
  }, [offlineModeKey, userId]);

  const persistActiveDevice = useCallback((deviceId) => {
    const key = userId ? `${ACTIVE_DEVICE_KEY}.${userId}` : ACTIVE_DEVICE_KEY;
    const operation = persistenceRef.current
      .catch(() => {})
      .then(() => (deviceId
        ? AsyncStorage.setItem(key, deviceId)
        : AsyncStorage.removeItem(key)));
    persistenceRef.current = operation;
    return operation;
  }, [userId]);

  const commitActiveDevice = useCallback((deviceId, rows) => {
    const normalized = normalizeDeviceId(deviceId);
    const assigned = findAssignedDevice(rows, normalized);
    if (!assigned) {
      activeDeviceIdRef.current = '';
      setActiveDeviceId('');
      return false;
    }
    activeDeviceIdRef.current = normalized;
    setActiveDeviceId(normalized);
    return true;
  }, []);

  const clearSelection = useCallback(() => {
    activeDeviceIdRef.current = '';
    setActiveDeviceId('');
  }, []);

  const loadCachedAssignment = useCallback(async (requestId, reason = '') => {
    const cachedDevice = userId
      ? await getVerifiedOfflineDevice(userId)
      : null;
    if (!requestEpoch.current.isCurrent(requestId)) return [];
    if (!cachedDevice) {
      setAssignmentStatus('unavailable');
      setError(reason || 'Connect to the internet to verify device ownership for this account.');
      return devicesRef.current;
    }
    const rows = [cachedDevice];
    setDevices(rows);
    setOwnershipOffline(Boolean(cachedDevice));
    commitActiveDevice(cachedDevice.id, rows);
    setAssignmentStatus('offline');
    setError('');
    return rows;
  }, [commitActiveDevice, userId]);

  const commitAssignedDevice = useCallback(async (device, requestId, rows) => {
    if (!requestEpoch.current.isCurrent(requestId)) return null;
    if (!commitActiveDevice(device.id, rows)) {
      throw new Error('The selected device is no longer assigned to this account.');
    }
    await saveVerifiedOfflineDevice(userId, device);
    setOwnershipOffline(false);
    return device;
  }, [commitActiveDevice, userId]);

  const loadDevices = useCallback(async (options = {}) => {
    const assignmentDeviceId = normalizeDeviceId(options.assignmentDeviceId);
    const requireFresh = options.requireFresh === true;
    if (!requireFresh && (selectionPendingRef.current || loadPendingRef.current)) {
      return devicesRef.current;
    }
    const requestId = requestEpoch.current.begin();
    if (!userId) {
      try {
        const saved = await AsyncStorage.getItem(LOCAL_DEVICE_DATA_KEY);
        const localDevice = saved ? JSON.parse(saved) : null;
        const localId = normalizeDeviceId(localDevice?.id);
        if (localId && requestEpoch.current.isCurrent(requestId)) {
          const rows = [{ ...localDevice, id: localId, device_name: localDevice.device_name || 'AquaSense ESP32' }];
          setDevices(rows);
          devicesRef.current = rows;
          activeDeviceIdRef.current = localId;
          setActiveDeviceId(localId);
          setLoadedUserId(LOCAL_SCOPE);
          setAssignmentStatus('confirmed');
          setOwnershipOffline(true);
          setError('');
          setLoading(false);
          return rows;
        }
      } catch (storageError) {
        setError('Saved device could not be loaded: ' + (storageError?.message || 'storage error'));
      }
      clearSelection();
      setDevices([]);
      devicesRef.current = [];
      setOwnershipOffline(false);
      setLoadedUserId(LOCAL_SCOPE);
      setLoading(false);
      setAssignmentStatus('unavailable');
      return [];
    }

    loadPendingRef.current = true;
    setLoading(true);
    setAssignmentStatus('loading');
    setError('');
    let assignmentResponseConfirmed = false;
    try {
      if (requireFresh && (!supabase || !accessToken || isOffline)) {
        throw new Error('Connect to the internet to verify device ownership for this account.');
      }
      if (!supabase || !accessToken || isOffline) {
        return await loadCachedAssignment(requestId);
      }

      setOwnershipOffline(false);
      const { data, error: invokeError } = await supabase.functions.invoke(
        'list-assigned-devices',
        { body: {} },
      );
      
      if (invokeError) throw invokeError;
      if (!Array.isArray(data?.devices)) {
        throw new Error('The server returned an invalid assigned-device list.');
      }

      const nextDevices = data.devices.filter(isValidAssignment);
      if (!requestEpoch.current.isCurrent(requestId)) return [];
      assignmentResponseConfirmed = true;
      setAssignmentStatus('confirmed');
      setDevices(nextDevices);

      if (assignmentDeviceId) {
        const assignedDevice = findAssignedDevice(nextDevices, assignmentDeviceId);
        if (assignedDevice) {
          if (!commitActiveDevice(assignedDevice.id, nextDevices)) {
            throw new Error('The selected device is no longer assigned to this account.');
          }
          await persistActiveDevice(assignedDevice.id);
          await saveVerifiedOfflineDevice(userId, assignedDevice);
          setOwnershipOffline(false);
        }
        return nextDevices;
      }

      const scopedKey = `${ACTIVE_DEVICE_KEY}.${userId}`;
      const savedId = await AsyncStorage.getItem(scopedKey);
      if (!requestEpoch.current.isCurrent(requestId)) return [];
      const current = findAssignedDevice(nextDevices, activeDeviceIdRef.current);
      const saved = findAssignedDevice(nextDevices, savedId);
      const candidate = current || saved || nextDevices[0] || null;
      if (!candidate) {
        clearSelection();
        await clearVerifiedOfflineDevice(userId);
        if (savedId) await AsyncStorage.removeItem(scopedKey);
        return nextDevices;
      }

      const verified = await commitAssignedDevice(candidate, requestId, nextDevices);
      if (verified && !current) {
        await persistActiveDevice(verified.id);
      }
      return nextDevices;
    } catch (loadError) {
      if (requestEpoch.current.isCurrent(requestId)) {
        if (!requireFresh && isNetworkFetchError(loadError)) {
          try {
            return await loadCachedAssignment(
              requestId,
              `${loadError?.message || 'The server is unavailable.'} No previously verified device is available offline.`,
            );
          } catch (cacheError) {
            setError(`${loadError?.message || 'Assigned devices could not be loaded.'} Offline access could not be restored: ${cacheError?.message || 'secure storage error'}`);
          }
        } else {
          setAssignmentStatus(assignmentResponseConfirmed ? 'confirmed' : 'unavailable');
          setError(loadError?.message || 'Assigned devices could not be loaded.');
          const status = Number(loadError?.status || loadError?.context?.status || 0);
          if (status === 401 || status === 403) {
            clearSelection();
            setDevices([]);
            setOwnershipOffline(false);
            try {
              await clearVerifiedOfflineDevice(userId);
            } catch (storageError) {
              setError(`${loadError?.message || 'Assigned devices could not be loaded.'} The saved offline device could not be cleared: ${storageError?.message || 'storage error'}`);
            }
            try {
              await persistActiveDevice('');
            } catch (storageError) {
              setError(`${loadError?.message || 'Assigned devices could not be loaded.'} Local selection could not be cleared: ${storageError?.message || 'storage error'}`);
            }
          }
        }
      }
      if (requireFresh) throw loadError;
      return [];
    } finally {
      if (requestEpoch.current.isCurrent(requestId)) {
        setLoadedUserId(userId);
        setLoading(false);
      }
      loadPendingRef.current = false;
    }
  }, [
    clearSelection,
    isOffline,
    loadCachedAssignment,
    persistActiveDevice,
    commitActiveDevice,
    accessToken,
    userId,
    commitAssignedDevice,
  ]);

  const connectLocalDevice = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const physicalDevice = await connectToAquaSenseWifi();
      const deviceId = normalizeDeviceId(physicalDevice?.device_id);
      if (!deviceId) throw new Error('The ESP32 did not provide a valid device ID.');
      const localDevice = {
        id: deviceId,
        device_name: physicalDevice?.name || 'AquaSense ESP32',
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
      setLoadedUserId(LOCAL_SCOPE);
      setAssignmentStatus('confirmed');
      setOwnershipOffline(true);
      setOfflineModeState({ userId: LOCAL_SCOPE, enabled: true, loading: false, error: '' });
      setError('');
      setLoading(false);
      return localDevice;
    } catch (connectError) {
      await disconnectAquaSenseWifi().catch(() => {});
      setLoading(false);
      setError(connectError?.message || 'Could not connect to the AquaSense ESP32.');
      throw connectError;
    }
  }, []);

  const selectDevice = useCallback(async (deviceId) => {
    const device = findAssignedDevice(devices, deviceId);
    if (!device) throw new Error('The selected device is not authorized.');
    loadPendingRef.current = false;
    selectionPendingRef.current = true;
    const requestId = requestEpoch.current.begin();
    clearSelection();
    setLoading(true);
    setError('');
    try {
      if (isOffline) {
        const cachedDevice = userId
          ? await getVerifiedOfflineDevice(userId)
          : null;
        if (!cachedDevice || cachedDevice.id !== device.id) {
          throw new Error('This device has no saved Owner verification for offline access.');
        }
        commitActiveDevice(cachedDevice.id, [cachedDevice]);
        setDevices([cachedDevice]);
        setOwnershipOffline(true);
        return cachedDevice;
      }
      if (!requestEpoch.current.isCurrent(requestId)) return null;
      await persistActiveDevice(device.id);
      if (!requestEpoch.current.isCurrent(requestId)) return null;
      commitActiveDevice(device.id, devices);
      await saveVerifiedOfflineDevice(userId, device);
      setOwnershipOffline(false);
      setError('');
      return device;
    } catch (selectionError) {
      if (requestEpoch.current.isCurrent(requestId)) {
        clearSelection();
        setError(selectionError?.message || 'The selected device is not authorized.');
      }
      throw selectionError;
    } finally {
      if (requestEpoch.current.isCurrent(requestId)) {
        selectionPendingRef.current = false;
        setLoading(false);
      }
    }
  }, [
    clearSelection,
    commitActiveDevice,
    devices,
    isOffline,
    persistActiveDevice,
    userId,
  ]);

  const clearActiveDevice = useCallback(async () => {
    requestEpoch.current.invalidate();
    clearSelection();
    setOwnershipOffline(false);
    selectionPendingRef.current = false;
    loadPendingRef.current = false;
    await persistActiveDevice('');
    await AsyncStorage.removeItem(LEGACY_ACTIVE_DEVICE_KEY);
    await AsyncStorage.removeItem(LOCAL_DEVICE_DATA_KEY);
    await clearVerifiedOfflineDevice(userId);
  }, [clearSelection, persistActiveDevice, userId]);

  const refreshSelectedDevice = useCallback(async () => {
    const deviceId = activeDeviceIdRef.current;
    const device = findAssignedDevice(devices, deviceId);
    if (!device || selectionPendingRef.current || loadPendingRef.current || loading) return;
    try {
      await loadDevices({ requireFresh: true });
    } catch (refreshError) {
      if (activeDeviceIdRef.current === deviceId) {
        setError(refreshError?.message || 'Device access could not be refreshed.');
      }
    }
  }, [
    devices,
    loadDevices,
    loading,
  ]);

  useEffect(() => {
    requestEpoch.current.invalidate();
    loadPendingRef.current = false;
    selectionPendingRef.current = false;

    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      const nextUserId = userId;
      const previousUserId = previousUserIdRef.current;
      if (previousUserId !== nextUserId) {
        previousUserIdRef.current = nextUserId;
        clearSelection();
        setDevices([]);
        setOwnershipOffline(false);
        setLoadedUserId('');
        if (previousUserId) {
          void Promise.all([
            AsyncStorage.removeItem(`${ACTIVE_DEVICE_KEY}.${previousUserId}`),
            AsyncStorage.removeItem(LEGACY_ACTIVE_DEVICE_KEY),
          ]).catch((storageError) => {
            setError(`The previous account's saved device selection could not be cleared: ${storageError?.message || 'storage error'}`);
          });
        }
      }
      if (!nextUserId) {
        void loadDevices();
        return;
      }
      void loadDevices();
    });

    return () => {
      cancelled = true;
    };
  }, [accessToken, userId, isOffline, clearSelection, loadDevices]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void loadDevices();
      }
    });
    const interval = setInterval(() => {
      void refreshSelectedDevice();
    }, 60000);
    return () => {
      subscription.remove();
      clearInterval(interval);
    };
  }, [loadDevices, refreshSelectedDevice]);

  const isAuthenticated = false;
  const offlineModeEnabled = offlineModeState.userId === LOCAL_SCOPE && offlineModeState.enabled;
  const offlineModeLoading = offlineModeState.userId === LOCAL_SCOPE && offlineModeState.loading;
  const offlineModeError = offlineModeState.userId === LOCAL_SCOPE ? offlineModeState.error : '';
  const isCurrentUserLoaded = !userId ? loadedUserId === LOCAL_SCOPE : isAuthenticated && isCurrentUserScope(loadedUserId, userId);
  const visibleDevices = isCurrentUserLoaded ? devices : EMPTY_DEVICE_LIST;
  const visibleActiveDeviceId = isCurrentUserLoaded ? activeDeviceId : '';
  const visibleLoading = isAuthenticated && !isCurrentUserLoaded ? true : loading;
  const visibleError = isCurrentUserLoaded ? error : '';
  const activeDevice = useMemo(() => {
    return findAssignedDevice(visibleDevices, visibleActiveDeviceId);
  }, [visibleDevices, visibleActiveDeviceId]);
  const isOwner = Boolean(activeDevice);

  const value = useMemo(() => ({
    devices: visibleDevices,
    activeDevice,
    activeDeviceId: visibleActiveDeviceId,
    isOwner,
    ownershipOffline,
    loading: visibleLoading,
    loadedUserId,
    assignmentStatus,
    offlineModeEnabled,
    offlineModeLoading,
    offlineModeError,
    setOfflineModeEnabled,
    connectLocalDevice,
    error: visibleError,
    loadDevices,
    selectDevice,
    clearActiveDevice,
    refreshSelectedDevice,
  }), [
    visibleDevices,
    activeDevice,
    visibleActiveDeviceId,
    isOwner,
    ownershipOffline,
    visibleLoading,
    loadedUserId,
    assignmentStatus,
    offlineModeEnabled,
    offlineModeLoading,
    offlineModeError,
    setOfflineModeEnabled,
    connectLocalDevice,
    visibleError,
    loadDevices,
    selectDevice,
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
