import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import {
  checkInternetReachable,
  getDeviceActivity,
  getDeviceSnapshot,
  isBackendConfigured,
  supabase,
  syncOfflineBatch,
} from './supabase';
import {
  BLE_CYCLE,
  BLE_MODE,
  BLE_STATUS,
  BLE_TURBIDITY,
  authorizeBleAdminSession,
  clearBleAdminSession,
  connectDevice,
  disconnectDevice,
  getAvailableCharacteristics,
  isBleConnected,
  newOperationId,
  readBleCharacteristic,
  subscribeBleAdapterState,
  subscribeBleCharacteristic,
  subscribeBleDisconnect,
  subscribeBleStatus,
  verifyBleDeviceIdentity,
  writeBleCommand,
} from './provisioning';
import {
  getOfflineAlerts,
  getOfflineCycles,
  getOfflineReadings,
  cacheCloudReadings,
  getUnsyncedOfflineAlerts,
  getLastKnownDeviceOnline,
  getUnsyncedOfflineCycles,
  getUnsyncedOfflineReadings,
  clearOfflineAlert,
  clearOfflineReadings,
  deleteOfflineReading,
  markAllOfflineAlertsRead,
  markOfflineAlertRead,
  markOfflineCyclesSynced,
  markOfflineAlertsSynced,
  markOfflineReadingsSynced,
  saveOfflineAlert,
  saveOfflineReading,
  saveLastKnownDeviceOnline,
  upsertOfflineCycle,
} from './offlineStorage';
import {
  recordAlertEvent,
  recordCloudSyncFailure,
  recordSensorUncalibratedAlert,
  resolveSensorUncalibratedAlerts,
} from './alertEvents';
import { useDevice } from './deviceContext';
import {
  createRequestEpoch,
  filterDeviceRecords,
} from './deviceScope';
import {
  createEmptySensorCalibration,
} from './sensorCalibrationMath';
import {
  loadSensorCalibration,
  resetSensorCalibration,
  saveSensorCalibration,
  saveSensorCalibrationDraft,
} from './sensorCalibrationStorage';
import { mergeSensorReadings } from './sensorReadings';
import { parseBleTurbidityPayload } from './bleTurbidityPayload';
import { getBleReconnectDelay, getBleReconnectStatus } from './bleConnectionPolicy';
import { classifyDataError } from './networkErrors';
import { getSensorAlertTransition } from './sensorAlertLifecycle';
import { connectToAquaSenseWifi, disconnectAquaSenseWifi, getAquaSenseWifiJson, isAquaSenseWifiConnected, withAquaSenseCloudNetwork } from './esp32Wifi';

const AquasenseContext = createContext(null);
const MAX_READINGS_IN_MEMORY = 200;

function hasValidRawAdc(reading) {
  const rawValue = reading?.raw_adc ?? reading?.turbidity_value ?? reading?.adc;
  if (rawValue === null || rawValue === undefined || rawValue === '') return false;
  const adc = Number(rawValue);
  return Number.isInteger(adc) && adc >= 0 && adc <= 4095;
}

function parseBleCyclePayload(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('C|')) return null;
  const parts = raw.split('|');
  if (parts.length < 9) return null;
  const state = parts[1] || 'idle';
  const cycleNumber = Number(parts[2]) || 0;
  const initialAdc = Number(parts[3]);
  const finalAdc = Number(parts[4]);
  const startedEpoch = Number(parts[5]) || 0;
  const endedEpoch = Number(parts[6]) || 0;
  const operationId = parts[7] || '';
  const mode = parts[8] || 'offline';

  return {
    state,
    cycleNumber,
    initialAdc: Number.isInteger(initialAdc) && initialAdc >= 0 && initialAdc <= 4095 ? initialAdc : null,
    finalAdc: Number.isInteger(finalAdc) && finalAdc >= 0 && finalAdc <= 4095 ? finalAdc : null,
    startedAt: startedEpoch > 1700000000 ? new Date(startedEpoch * 1000).toISOString() : null,
    endedAt: endedEpoch > 1700000000 ? new Date(endedEpoch * 1000).toISOString() : null,
    operationId,
    mode,
  };
}

function parseBleDeviceState(raw) {
  if (!raw || typeof raw !== 'string' || !raw.startsWith('STATE|')) return null;
  const values = {};
  raw.split('|').slice(1).forEach((part) => {
    const [key, value] = part.split('=');
    if (['WIFI', 'MQTT', 'BLE'].includes(key) && (value === '0' || value === '1')) {
      values[key.toLowerCase()] = value === '1';
    }
  });
  if (!Object.prototype.hasOwnProperty.call(values, 'wifi') ||
      !Object.prototype.hasOwnProperty.call(values, 'mqtt') ||
      !Object.prototype.hasOwnProperty.call(values, 'ble')) {
    return null;
  }
  return values;
}

export function AquasenseProvider({ children, refreshMs = 30000 }) {
  const {
    activeDevice,
    activeDeviceId,
    isOwner,
    offlineModeEnabled,
    offlineModeLoading,
    setOfflineModeEnabled,
    loading: deviceLoading,
    error: deviceSelectionError,
  } = useDevice();
  const [snapshot, setSnapshot] = useState({ device: null, readings: [] });
  const [realtimeReadings, setRealtimeReadings] = useState([]);
  const [sensorCalibration, setSensorCalibration] = useState(createEmptySensorCalibration);
  const [sensorCalibrationLoading, setSensorCalibrationLoading] = useState(Boolean(activeDeviceId));
  const [sensorCalibrationError, setSensorCalibrationError] = useState('');
  const [loading, setLoading] = useState(Boolean(activeDeviceId));
  const [error, setError] = useState('');
  const [lastSyncedAt, setLastSyncedAt] = useState(null);
  const [backendStatus, setBackendStatus] = useState(isBackendConfigured ? 'unselected' : 'unconfigured');

  // BLE Offline Live Monitoring state
  const [bleStatus, setBleStatus] = useState('disconnected'); // 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error'
  const [bleError, setBleError] = useState('');
  const [deviceLinkState, setDeviceLinkState] = useState(null);
  const [bleReadings, setBleReadings] = useState([]);
  const [bleSensorValid, setBleSensorValid] = useState(false);
  const [bleSensorFault, setBleSensorFault] = useState('');
  const [bleLastReceivedAt, setBleLastReceivedAt] = useState(null);
  const [bleHeartbeatAt, setBleHeartbeatAt] = useState(null);
  const [bleCycleState, setBleCycleState] = useState(null);
  const [cycleNotification, setCycleNotification] = useState(null);
  const [suggestionDismissed, setSuggestionDismissed] = useState(false);
  const [wifiApStatus, setWifiApStatus] = useState('disconnected');
  const [wifiApError, setWifiApError] = useState('');
  const [wifiApReadings, setWifiApReadings] = useState([]);
  const [wifiApSensorValid, setWifiApSensorValid] = useState(false);
  const [wifiApLastReceivedAt, setWifiApLastReceivedAt] = useState(null);
  const [wifiApCycleState, setWifiApCycleState] = useState(null);

  // Offline local history & synchronization state
  const [offlineReadings, setOfflineReadings] = useState([]);
  const [offlineAlerts, setOfflineAlerts] = useState([]);
  const [deviceStatusReady, setDeviceStatusReady] = useState(false);
  const [unsyncedCount, setUnsyncedCount] = useState(0);
  const [syncStatus, setSyncStatus] = useState('idle'); // 'idle' | 'syncing' | 'synced' | 'error'
  const [syncError, setSyncError] = useState('');
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const syncInFlight = useRef(false);
  const syncIdleWaiters = useRef([]);
  const historyClearInProgress = useRef(false);
  const bleConnecting = useRef(false);
  const bleConnectPromiseRef = useRef(null);
  const offlineModeConnectAttemptRef = useRef('');
  const manualBleDisconnect = useRef(false);
  const bleAutoReconnectRef = useRef(false);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const bleAdapterSubRef = useRef(null);
  const bleAdapterPoweredOnRef = useRef(false);
  const scheduleBleReconnectRef = useRef(null);
  const bleAdapterStateHandlerRef = useRef(null);
  const turbiditySubRef = useRef(null);
  const cycleSubRef = useRef(null);
  const statusSubRef = useRef(null);
  const lastSavedPersistMsRef = useRef(0);
  const lastAlertStatusRef = useRef(null);
  const sensorAlertStateRef = useRef(null);
  const previousDeviceOnlineRef = useRef(null);
  const prevCycleStateRef = useRef(null);
  const mountedRef = useRef(true);
  const wasOwnerRef = useRef(isOwner);
  const activeDeviceIdRef = useRef(activeDeviceId);
  const backendDeviceIdRef = useRef('');
  const errorDeviceIdRef = useRef(activeDeviceId);
  const lastSyncedDeviceIdRef = useRef(activeDeviceId);
  const bleErrorDeviceIdRef = useRef(activeDeviceId);
  const loadingDeviceIdRef = useRef(activeDeviceId);
  const countDeviceIdRef = useRef(activeDeviceId);
  const bleBoundDeviceIdRef = useRef('');
  const requestEpoch = useRef(createRequestEpoch());
  const calibrationRequestId = useRef(0);
  const syncDeviceIdRef = useRef('');
  const wifiPollTimerRef = useRef(null);
  const wifiApConnectPromiseRef = useRef(null);
  const wifiLastPersistMsRef = useRef(0);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  const setScopedBackendStatus = useCallback((deviceId, status) => {
    if (activeDeviceIdRef.current !== deviceId) return;
    backendDeviceIdRef.current = deviceId;
    setBackendStatus(status);
  }, []);

  const reloadLocalCounts = useCallback(async () => {
    const deviceId = activeDeviceId;
    if (!deviceId) {
      if (mountedRef.current) {
        setOfflineReadings([]);
        setOfflineAlerts([]);
        setUnsyncedCount(0);
      }
      return { readings: [], unsyncedTotal: 0, error: null };
    }
    try {
      const [readings, unsyncedR, unsyncedC, alerts, unsyncedA] = await Promise.all([
        getOfflineReadings(deviceId),
        getUnsyncedOfflineReadings(deviceId),
        getUnsyncedOfflineCycles(deviceId),
        getOfflineAlerts(deviceId),
        getUnsyncedOfflineAlerts(deviceId),
      ]);
      if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) {
        return { readings: [], unsyncedTotal: 0 };
      }
      setOfflineReadings(readings);
      setOfflineAlerts(alerts);
      countDeviceIdRef.current = deviceId;
      const total = unsyncedR.length + unsyncedC.length + unsyncedA.length;
      setUnsyncedCount(total);
      return { readings, unsyncedTotal: total, error: null };
    } catch (queueError) {
      if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
        setSyncStatus('error');
        setSyncError(`Could not read the local synchronization queue: ${queueError?.message || 'storage error'}`);
      }
      return { readings: [], unsyncedTotal: null, error: queueError };
    }
  }, [activeDeviceId]);

  const isCurrentDevice = useCallback((deviceId) => (
    mountedRef.current && Boolean(deviceId) && activeDeviceIdRef.current === deviceId
  ), []);

  const refresh = useCallback(async () => {
    if (offlineModeEnabled) {
      setLoading(false);
      setError('');
      return;
    }
    if (!isBackendConfigured) {
      backendDeviceIdRef.current = '';
      setBackendStatus('unconfigured');
      setLoading(false);
      return;
    }
    const deviceId = activeDeviceId;
    if (!deviceId) {
      backendDeviceIdRef.current = '';
      setSnapshot({ device: null, readings: [] });
      setRealtimeReadings([]);
      setBackendStatus(deviceLoading ? 'connecting' : 'unselected');
      setLoading(Boolean(deviceLoading));
      setError('');
      return;
    }
    const requestId = requestEpoch.current.begin();
    try {
      const next = await getDeviceSnapshot(deviceId);
      if (!mountedRef.current
          || activeDeviceIdRef.current !== deviceId
          || !requestEpoch.current.isCurrent(requestId)) return;
      const readings = filterDeviceRecords(next.readings, deviceId).slice(0, MAX_READINGS_IN_MEMORY);
      setSnapshot({
        ...next,
        readings,
      });
      setLastSyncedAt(new Date());
      lastSyncedDeviceIdRef.current = deviceId;
      errorDeviceIdRef.current = deviceId;
      setError('');
      setScopedBackendStatus(deviceId, 'connected');
    } catch (e) {
      if (!mountedRef.current
          || activeDeviceIdRef.current !== deviceId
          || !requestEpoch.current.isCurrent(requestId)) return;
      errorDeviceIdRef.current = deviceId;
      const dataError = classifyDataError(e);
      console.error('[Data] Device snapshot request failed', {
        kind: dataError.kind,
        code: e?.code || '',
        status: Number(e?.status || e?.context?.status || 0),
      });
      setError(dataError.message);
      setScopedBackendStatus(deviceId, (status) => (
        status === 'connected' ? 'reconnecting' : 'disconnected'
      ));
    } finally {
      if (mountedRef.current
          && activeDeviceIdRef.current === deviceId
          && requestEpoch.current.isCurrent(requestId)) setLoading(false);
    }
  }, [activeDeviceId, deviceLoading, offlineModeEnabled, reloadLocalCounts, setScopedBackendStatus]);

  const clearLiveSensorReadings = useCallback((deviceId) => {
    if (!isCurrentDevice(deviceId)) return;
    const scopedDeviceId = String(deviceId).toLowerCase();
    setSnapshot((current) => (
      String(current.device?.id || '').toLowerCase() === scopedDeviceId
        ? { ...current, readings: [] }
        : current
    ));
    setBleReadings([]);
    setRealtimeReadings((current) => current.filter(
      (reading) => String(reading.device_id || '').toLowerCase() !== scopedDeviceId,
    ));
  }, [isCurrentDevice]);

  const saveSensorCalibrationDraftSettings = useCallback(async (nextCalibration) => {
    const deviceId = activeDeviceId;
    if (!deviceId) throw new Error('Select an authorized device before saving calibration settings.');
    const saved = await saveSensorCalibrationDraft(deviceId, nextCalibration);
    if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
      setSensorCalibration(saved);
      setSensorCalibrationError('');
    }
    return saved;
  }, [activeDeviceId]);

  const saveSensorCalibrationSettings = useCallback(async (nextCalibration) => {
    const deviceId = activeDeviceId;
    if (!deviceId) throw new Error('Select an authorized device before saving calibration settings.');
    const saved = await saveSensorCalibration(deviceId, nextCalibration);
    if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
      setSensorCalibration(saved);
      setSensorCalibrationError('');
    }
    return saved;
  }, [activeDeviceId]);

  const clearSensorCalibrationSettings = useCallback(async () => {
    const deviceId = activeDeviceId;
    if (!deviceId) throw new Error('Select an authorized device before resetting calibration.');
    const cleared = await resetSensorCalibration(deviceId);
    if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
      setSensorCalibration(cleared);
      setSensorCalibrationError('');
    }
    return cleared;
  }, [activeDeviceId]);

  useEffect(() => {
    const deviceId = activeDeviceId;
    const requestId = calibrationRequestId.current + 1;
    calibrationRequestId.current = requestId;
    Promise.resolve().then(() => {
      setSensorCalibration(createEmptySensorCalibration());
      setSensorCalibrationError('');
      setSensorCalibrationLoading(Boolean(deviceId));
    });
    if (!deviceId) return undefined;
    let active = true;
    void loadSensorCalibration(deviceId)
      .then((calibration) => {
        if (active
            && mountedRef.current
            && activeDeviceIdRef.current === deviceId
            && calibrationRequestId.current === requestId) {
          setSensorCalibration(calibration);
        }
      })
      .catch((calibrationError) => {
        if (active
            && mountedRef.current
            && activeDeviceIdRef.current === deviceId
            && calibrationRequestId.current === requestId) {
          setSensorCalibrationError(calibrationError?.message || 'Could not load sensor calibration settings.');
        }
      })
      .finally(() => {
        if (active
            && mountedRef.current
            && activeDeviceIdRef.current === deviceId
            && calibrationRequestId.current === requestId) {
          setSensorCalibrationLoading(false);
        }
      });
    return () => { active = false; };
  }, [activeDeviceId]);

  const syncOfflineData = useCallback(async ({ silent = false } = {}) => {
    const deviceId = activeDeviceId;
    if (!isOwner || !deviceId) return false;
    if (!isBackendConfigured || syncInFlight.current || historyClearInProgress.current) return false;
    syncInFlight.current = true;
    syncDeviceIdRef.current = deviceId;
    if (mountedRef.current) {
      setSyncStatus('syncing');
      if (!silent) setSyncError('');
    }

    let readingUploadFailed = false;
    let unsyncedReadings = [];
    const failureMessages = [];
    try {
      const [readings, cycles] = await Promise.all([
        getUnsyncedOfflineReadings(deviceId),
        getUnsyncedOfflineCycles(deviceId),
      ]);
      unsyncedReadings = readings;
      if (!isCurrentDevice(deviceId)) return false;
      if (!readings.length && !cycles.length && !(await getUnsyncedOfflineAlerts(deviceId)).length) {
        if (mountedRef.current) {
          setUnsyncedCount(0);
          setSyncStatus('idle');
          setSyncError('');
        }
        return true;
      }

      const reachable = await withAquaSenseCloudNetwork(() => checkInternetReachable());
      if (!reachable) {
        failureMessages.push('Internet connection is not reachable yet.');
        if (isCurrentDevice(deviceId)) {
          setSyncStatus('error');
          if (!silent) setSyncError(failureMessages[0]);
        }
        return false;
      }

      const confirmedReadingIds = new Set();
      for (let i = 0; i < unsyncedReadings.length; i += 50) {
        const batch = unsyncedReadings.slice(i, i + 50);
        if (!isCurrentDevice(deviceId)) return false;
        let results;
        try {
          ({ readings: results } = await withAquaSenseCloudNetwork(() => syncOfflineBatch({ deviceId, readings: batch })));
        } catch (error) {
          readingUploadFailed = true;
          failureMessages.push(error?.message || 'Reading synchronization failed.');
          break;
        }

        const syncedIds = [];
        batch.forEach((reading, index) => {
          const result = results[index];
          const id = String(reading.device_reading_id);
          if (result?.synced === true && result.id === id) {
            syncedIds.push(id);
            confirmedReadingIds.add(id);
          } else {
            readingUploadFailed = true;
            failureMessages.push(result?.reason || 'A queued reading was not confirmed by the server.');
          }
        });
        if (syncedIds.length) {
          await markOfflineReadingsSynced(deviceId, syncedIds);
        }
      }

      if (unsyncedReadings.length
          && unsyncedReadings.every((reading) => confirmedReadingIds.has(String(reading.device_reading_id)))) {
        const firstId = unsyncedReadings[0].device_reading_id;
        const lastId = unsyncedReadings[unsyncedReadings.length - 1].device_reading_id;
        try {
          await withAquaSenseCloudNetwork(() => recordAlertEvent(
            deviceId,
            'cloud_sync_successful',
            `cloud-sync-success:${firstId}:${lastId}`,
          ));
        } catch (error) {
          failureMessages.push(`Could not save the cloud-sync success alert: ${error?.message || 'storage error'}`);
        }
      }

      for (let i = 0; i < cycles.length; i += 50) {
        const batch = cycles.slice(i, i + 50);
        if (!isCurrentDevice(deviceId)) return false;
        try {
          const { cycles: results } = await withAquaSenseCloudNetwork(() => syncOfflineBatch({ deviceId, cycles: batch }));
          const acknowledged = [];
          batch.forEach((cycle, index) => {
            const result = results[index];
            if (result?.synced === true && result.id === String(cycle.start_operation_id)) {
              acknowledged.push(cycle);
            } else {
              failureMessages.push(result?.reason || 'A queued filtration cycle was not confirmed by the server.');
            }
          });
          if (acknowledged.length) await markOfflineCyclesSynced(deviceId, acknowledged);
        } catch (error) {
          failureMessages.push(error?.message || 'Filtration-cycle synchronization failed.');
          break;
        }
      }

      const unsyncedAlerts = await getUnsyncedOfflineAlerts(deviceId);
      for (let i = 0; i < unsyncedAlerts.length; i += 50) {
        const batch = unsyncedAlerts.slice(i, i + 50);
        if (!isCurrentDevice(deviceId)) return false;
        try {
          const { alerts: results } = await withAquaSenseCloudNetwork(() => syncOfflineBatch({ deviceId, alerts: batch }));
          const acknowledgedIds = [];
          batch.forEach((alert, index) => {
            const result = results[index];
            if (result?.synced === true && result.id === String(alert.event_key)) {
              acknowledgedIds.push(alert.id);
            } else {
              failureMessages.push(result?.reason || 'A queued alert was not confirmed by the server.');
            }
          });
          if (acknowledgedIds.length) await markOfflineAlertsSynced(deviceId, acknowledgedIds);
        } catch (error) {
          failureMessages.push(error?.message || 'Alert synchronization failed.');
          break;
        }
      }

      if (readingUploadFailed && unsyncedReadings.length) {
        try {
          await withAquaSenseCloudNetwork(() => recordCloudSyncFailure(deviceId));
        } catch (error) {
          failureMessages.push(`Could not save the cloud-sync failure alert: ${error?.message || 'storage error'}`);
        }
      }

      const counts = await reloadLocalCounts();
      if (!isCurrentDevice(deviceId)) return false;
      if (counts.error) return false;
      if (counts.unsyncedTotal > 0) {
        if (isCurrentDevice(deviceId)) {
          setSyncStatus('error');
          setSyncError(failureMessages[0] || `${counts.unsyncedTotal} record(s) remain pending confirmation.`);
        }
        return false;
      }

      await withAquaSenseCloudNetwork(() => refresh());
      if (!isCurrentDevice(deviceId)) return false;
      if (isCurrentDevice(deviceId)) {
        setSyncStatus('synced');
        setSyncError('');
        setLastCloudSyncAt(new Date());
      }
      return true;
    } catch (error) {
      failureMessages.push(error?.message || 'Synchronization failed.');
      if (readingUploadFailed && unsyncedReadings.length) {
        try {
          await withAquaSenseCloudNetwork(() => recordCloudSyncFailure(deviceId));
        } catch (alertError) {
          failureMessages.push(`Could not save the cloud-sync failure alert: ${alertError?.message || 'storage error'}`);
        }
      }
      if (isCurrentDevice(deviceId)) {
        setSyncStatus('error');
        setSyncError(failureMessages[0]);
      }
      if (isCurrentDevice(deviceId)) await reloadLocalCounts();
      return false;
    } finally {
      syncInFlight.current = false;
      syncIdleWaiters.current.splice(0).forEach((resolve) => resolve());
    }
  }, [activeDeviceId, isOwner, isCurrentDevice, refresh, reloadLocalCounts]);

  const withOfflineSyncPaused = useCallback(async (deviceId, task) => {
    if (!isOwner || !isCurrentDevice(deviceId)) {
      throw new Error('Select an owned device before clearing sensor history.');
    }
    historyClearInProgress.current = true;
    try {
      if (syncInFlight.current) {
        await new Promise((resolve) => syncIdleWaiters.current.push(resolve));
      }
      if (!isCurrentDevice(deviceId)) {
        throw new Error('The selected device changed before history could be cleared.');
      }
      return await task();
    } finally {
      historyClearInProgress.current = false;
    }
  }, [isCurrentDevice, isOwner]);

  const cleanupBleSubscriptions = useCallback(async () => {
    const subT = turbiditySubRef.current;
    const subC = cycleSubRef.current;
    const subS = statusSubRef.current;
    turbiditySubRef.current = null;
    cycleSubRef.current = null;
    statusSubRef.current = null;
    if (subT) await subT.remove().catch(() => {});
    if (subC) await subC.remove().catch(() => {});
    if (subS) await subS.remove().catch(() => {});
  }, []);

  const clearReconnectTimer = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const resetLiveBleReadings = useCallback(() => {
    // Keep the last BLE points in memory during reconnects so the graph does not
    // clear and redraw when Bluetooth briefly drops or changes connection mode.
    setBleSensorValid(false);
    setBleSensorFault('');
    setBleLastReceivedAt(null);
    setBleHeartbeatAt(null);
    setDeviceLinkState(null);
    setBleCycleState(null);
    setCycleNotification(null);
  }, []);

  // BLE is no longer the Offline Mode transport. A legacy BLE disconnect must
  // never switch off the direct Wi-Fi Offline Mode preference.
  const disableOfflineModeAfterBleLoss = useCallback(async (reason = 'Bluetooth connection was lost.') => {
    manualBleDisconnect.current = true;
    bleAutoReconnectRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
    bleBoundDeviceIdRef.current = '';
    await cleanupBleSubscriptions();
    if (mountedRef.current) {
      setBleStatus('disconnected');
      resetLiveBleReadings();
      setBleError(reason);
    }
  }, [cleanupBleSubscriptions, clearReconnectTimer, resetLiveBleReadings]);


  useEffect(() => {
    if (wasOwnerRef.current && !isOwner) {
      void clearBleAdminSession().catch(async () => {
        await disconnectDevice().catch(() => {});
        if (mountedRef.current) {
          setBleStatus('disconnected');
          setDeviceLinkState(null);
          resetLiveBleReadings();
        }
      });
    }
    wasOwnerRef.current = isOwner;
  }, [isOwner, resetLiveBleReadings]);

  const handleIncomingTurbidity = useCallback((rawMessage) => {
    const deviceId = bleBoundDeviceIdRef.current;
    if (!deviceId || deviceId !== activeDeviceIdRef.current) return;
    const parsed = parseBleTurbidityPayload(rawMessage);
    if (!parsed || !mountedRef.current) return;

    const now = Date.now();
    setNowMs(now);
    setBleLastReceivedAt(new Date(now));
    setBleHeartbeatAt(new Date(now));
    setBleSensorValid(parsed.valid);
    setBleSensorFault(parsed.fault);
    const nextSensorAlertState = !parsed.valid
      ? 'invalid'
      : parsed.ntuValue === null
        ? 'uncalibrated'
        : 'valid';
    const alertTransition = getSensorAlertTransition(sensorAlertStateRef.current, nextSensorAlertState);
    sensorAlertStateRef.current = alertTransition.nextState;
    if (alertTransition.recordDisconnected) {
      void recordAlertEvent(deviceId, 'sensor_disconnected', `sensor-disconnected:${newOperationId()}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save sensor alert:', alertError));
    }
    if (alertTransition.recordUncalibrated) {
      void recordSensorUncalibratedAlert(deviceId, `sensor-uncalibrated:${newOperationId()}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save calibration alert:', alertError));
    }
    if (alertTransition.resolveUncalibrated) {
      void resolveSensorUncalibratedAlerts(deviceId)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not resolve calibration alerts:', alertError));
    }
    if (!parsed.valid) return;

    const readingId = parsed.readingId || newOperationId();
    const row = {
      id: `ble:${readingId}`,
      device_reading_id: readingId,
      device_id: deviceId,
      ntu_value: parsed.ntuValue,
      clarity_percentage: parsed.clarityPercentage,
      water_status: parsed.waterStatus,
      created_at: parsed.createdAt,
      data_source: 'physical_sensor',
      source_mode: 'ble_offline',
    };

    setBleReadings((current) => mergeSensorReadings(current, [row]));

    // Persist readings every 5 seconds (matching ESP32 queue cadence & sharing the same reading_id).
    const shouldPersist = parsed.persist || (now - lastSavedPersistMsRef.current >= 5000);
    if (shouldPersist) {
      lastSavedPersistMsRef.current = now;
      if (parsed.ntuValue === null) {
        setSyncStatus('error');
        setSyncError('Firmware did not provide a valid NTU value.');
      } else {
        void saveOfflineReading(row).then(() => {
          if (!mountedRef.current) return;
          void reloadLocalCounts();
        }).catch((storageError) => {
          if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
            setSyncStatus('error');
            setSyncError(`Could not save an offline sensor reading: ${storageError?.message || 'storage error'}`);
          }
        });
      }

      if ((parsed.waterStatus === 'Warning' || parsed.waterStatus === 'Poor') &&
          lastAlertStatusRef.current !== parsed.waterStatus) {
        const alertRecord = {
          id: `ble-alert:${readingId}`,
          device_reading_id: readingId,
          device_id: deviceId,
          message: parsed.waterStatus === 'Poor'
            ? 'Turbidity reached the poor water quality range. Check the water and filter.'
            : 'Turbidity reached the warning range. Monitor the filter and water quality.',
          severity: parsed.waterStatus.toLowerCase(),
          is_read: false,
          created_at: parsed.createdAt,
          source_mode: 'ble_offline',
        };
        void saveOfflineAlert(alertRecord).then((alerts) => {
          if (mountedRef.current && activeDeviceIdRef.current === deviceId) setOfflineAlerts(alerts);
        }).catch((storageError) => {
          console.warn('[Alerts] Could not save offline sensor alert:', storageError);
        });
      }
      lastAlertStatusRef.current = parsed.waterStatus;
    }
  }, [reloadLocalCounts]);

  const handleIncomingDeviceState = useCallback((rawMessage) => {
    const deviceId = bleBoundDeviceIdRef.current;
    if (!deviceId || deviceId !== activeDeviceIdRef.current) return;
    const parsed = parseBleDeviceState(rawMessage);
    if (parsed && mountedRef.current) {
      const now = Date.now();
      setNowMs(now);
      setBleHeartbeatAt(new Date(now));
      setDeviceLinkState({ ...parsed, device_id: deviceId });
    }
  }, []);

  const handleIncomingCycleState = useCallback((rawMessage) => {
    const deviceId = bleBoundDeviceIdRef.current;
    if (!deviceId || deviceId !== activeDeviceIdRef.current) return;
    const parsed = parseBleCyclePayload(rawMessage);
    if (!parsed || !mountedRef.current) return;

    setBleCycleState({ ...parsed, device_id: deviceId });
    const prevState = prevCycleStateRef.current;
    prevCycleStateRef.current = parsed.state;

    if (prevState && prevState !== parsed.state) {
      if (parsed.state === 'completed') {
        setCycleNotification({
          type: 'completed',
          device_id: deviceId,
          cycleNumber: parsed.cycleNumber,
          initialAdc: parsed.initialAdc,
          finalAdc: parsed.finalAdc,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} completed.`,
        });
      } else if (parsed.state === 'in_progress') {
        setCycleNotification({
          type: 'started',
          device_id: deviceId,
          cycleNumber: parsed.cycleNumber,
          initialAdc: parsed.initialAdc,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} started.`,
        });
      } else if (parsed.state === 'cancelled') {
        setCycleNotification({
          type: 'cancelled',
          device_id: deviceId,
          cycleNumber: parsed.cycleNumber,
          timestamp: new Date().toISOString(),
          message: `Filtration cycle #${parsed.cycleNumber} cancelled.`,
        });
      }
    }

    if (parsed.mode === 'offline' && parsed.operationId && parsed.state !== 'idle') {
      void (async () => {
        const currentCycles = await getOfflineCycles(deviceId);
        const existing = currentCycles.find((item) => (
          item.start_operation_id === parsed.operationId ||
          item.completion_operation_id === parsed.operationId ||
          item.cancellation_operation_id === parsed.operationId
        ));
        if (existing && existing.status !== 'in_progress' && parsed.state === 'in_progress') {
          return;
        }
        if (existing && existing.status !== 'in_progress' && parsed.state !== existing.status) {
          console.warn('[BLE] Ignoring a conflicting terminal cycle snapshot.');
          return;
        }
        if (parsed.state === 'in_progress' && !existing) {
          await upsertOfflineCycle({
            id: `offline-cycle-${parsed.operationId}`,
            device_id: deviceId,
            cycle_number: parsed.cycleNumber || currentCycles.length + 1,
            start_operation_id: parsed.operationId,
            completion_operation_id: null,
            cancellation_operation_id: null,
            started_at: parsed.startedAt || new Date().toISOString(),
            completed_at: null,
            cancelled_at: null,
            initial_turbidity: parsed.initialAdc,
            final_turbidity: null,
            status: 'in_progress',
            source_mode: 'ble_offline',
            synced: false,
          });
        } else if (existing && parsed.state !== existing.status) {
          await upsertOfflineCycle({
            ...existing,
            device_id: deviceId,
            status: parsed.state,
            completed_at: parsed.state === 'completed' ? (parsed.endedAt || new Date().toISOString()) : existing.completed_at,
            cancelled_at: parsed.state === 'cancelled' ? (parsed.endedAt || new Date().toISOString()) : existing.cancelled_at,
            final_turbidity: parsed.state === 'completed' ? (parsed.finalAdc ?? existing.final_turbidity) : existing.final_turbidity,
            completion_operation_id: parsed.state === 'completed' ? (parsed.operationId || existing.completion_operation_id) : existing.completion_operation_id,
            cancellation_operation_id: parsed.state === 'cancelled' ? (parsed.operationId || existing.cancellation_operation_id) : existing.cancellation_operation_id,
            synced: false,
          });
        }
      })().catch((storageError) => {
        console.warn('[Filtration] Could not save offline cycle state:', storageError);
      });
    }
  }, []);

  const pollWifiApOnce = useCallback(async (deviceId) => {
    const [reading, status, cycle] = await Promise.all([
      getAquaSenseWifiJson('/api/v1/readings/current', { deviceId, timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/status', { timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/cycles', { timeoutMs: 5000 }),
    ]);
    if (activeDeviceIdRef.current !== deviceId) return;
    if (status?.connected !== true || status?.wifi_ap !== true) {
      throw new Error('The ESP32 Wi-Fi access point is no longer available.');
    }

    const rawAdc = Number(reading?.raw_adc);
    const receivedAt = new Date();
    setNowMs(receivedAt.getTime());
    setWifiApLastReceivedAt(receivedAt);
    setWifiApSensorValid(reading?.valid === true && Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095);
    setWifiApCycleState(cycle && typeof cycle === 'object' ? { ...cycle, device_id: deviceId } : null);

    // Rebuild the phone's cycle history from the ESP32's persisted cycle state.
    // This also restores an active/completed cycle after reinstalling the app.
    void (async () => {
      const startOperationId = String(cycle?.start_operation_id || '');
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(startOperationId)) return;
      const cycleStatus = cycle?.active === true
        ? 'in_progress'
        : ['completed', 'cancelled'].includes(cycle?.status) ? cycle.status : null;
      if (!cycleStatus) return;
      const localCycles = await getOfflineCycles(deviceId);
      const existing = localCycles.find((item) => item.start_operation_id === startOperationId);
      const startedEpoch = Number(cycle.started_at_epoch);
      const endedEpoch = Number(cycle.completed_at_epoch);
      const startedAt = startedEpoch > 1700000000
        ? new Date(startedEpoch * 1000).toISOString()
        : existing?.started_at || receivedAt.toISOString();
      const endedAt = endedEpoch > 1700000000
        ? new Date(endedEpoch * 1000).toISOString()
        : existing?.completed_at || existing?.cancelled_at || null;
      const endOperationId = String(cycle.end_operation_id || '');
      const nextRecord = {
        ...(existing || {}),
        id: existing?.id || `offline-cycle-${startOperationId}`,
        device_id: deviceId,
        cycle_number: Math.max(1, Number(cycle.cycle_number) || Number(existing?.cycle_number) || 1),
        start_operation_id: startOperationId,
        completion_operation_id: cycleStatus === 'completed' ? (endOperationId || existing?.completion_operation_id || null) : null,
        cancellation_operation_id: cycleStatus === 'cancelled' ? (endOperationId || existing?.cancellation_operation_id || null) : null,
        started_at: startedAt,
        completed_at: cycleStatus === 'completed' ? endedAt : null,
        cancelled_at: cycleStatus === 'cancelled' ? endedAt : null,
        initial_turbidity: existing?.initial_turbidity
          ?? (Number.isInteger(Number(cycle.initial_adc)) && Number(cycle.initial_adc) >= 0 && Number(cycle.initial_adc) <= 4095
            ? Number(cycle.initial_adc) : null),
        final_turbidity: existing?.final_turbidity
          ?? (Number.isInteger(Number(cycle.final_adc)) && Number(cycle.final_adc) >= 0 && Number(cycle.final_adc) <= 4095
            ? Number(cycle.final_adc) : null),
        status: cycleStatus,
        source_mode: 'wifi_ap_offline',
        synced: false,
      };
      const unchanged = existing
        && existing.status === nextRecord.status
        && existing.cycle_number === nextRecord.cycle_number
        && existing.completed_at === nextRecord.completed_at
        && existing.cancelled_at === nextRecord.cancelled_at;
      if (!unchanged) await upsertOfflineCycle(nextRecord);
    })().catch((storageError) => {
      console.warn('[Filtration] Could not restore ESP32 cycle state:', storageError?.message || storageError);
    });

    if (Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095) {
      const epoch = Number(reading.created_at_epoch);
      const createdAt = Number.isFinite(epoch) && epoch > 1700000000
        ? new Date(epoch * 1000).toISOString()
        : receivedAt.toISOString();
      const statuses = ['Good', 'Warning', 'Poor', 'Uncalibrated'];
      const waterStatus = statuses.includes(reading.water_status) ? reading.water_status : 'Uncalibrated';
      const readingId = newOperationId();
      const ntuValue = Number(reading?.ntu_value);
      const ntuCalibrated = reading?.ntu_calibrated === true
        && Number.isFinite(ntuValue) && ntuValue >= 0 && ntuValue <= 3000;
      const ntuEstimateRaw = Number(reading?.ntu_estimate);
      const ntuEstimate = reading?.ntu_estimated === true
        && Number.isFinite(ntuEstimateRaw) && ntuEstimateRaw >= 0 && ntuEstimateRaw <= 3000
        ? ntuEstimateRaw : null;
      const sensorVoltage = Number(reading?.sensor_voltage);
      const clarity = Number(reading?.clarity_percentage);
      const row = {
        id: `wifi-ap:${readingId}`,
        device_reading_id: readingId,
        device_id: deviceId,
        turbidity_value: rawAdc,
        raw_adc: rawAdc,
        sensor_voltage: Number.isFinite(sensorVoltage) ? sensorVoltage : null,
        ntu_value: ntuCalibrated ? ntuValue : null,
        ntu_calibrated: ntuCalibrated,
        ntu_estimate: ntuEstimate,
        ntu_estimated: ntuEstimate !== null,
        clarity_percentage: Number.isFinite(clarity) && clarity >= 0 && clarity <= 100 ? clarity : null,
        water_status: waterStatus,
        created_at: createdAt,
        data_source: 'physical_sensor',
        source_mode: 'wifi_ap_offline',
      };
      setWifiApReadings((current) => mergeSensorReadings(current, [row]).slice(0, MAX_READINGS_IN_MEMORY));
      if (reading.valid === true && receivedAt.getTime() - wifiLastPersistMsRef.current >= 5000) {
        wifiLastPersistMsRef.current = receivedAt.getTime();
        void saveOfflineReading(row)
          .then(() => {
            if (mountedRef.current && activeDeviceIdRef.current === deviceId) void reloadLocalCounts();
          })
          .catch((storageError) => {
            if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
              setSyncStatus('error');
              setSyncError(`Could not save an offline sensor reading: ${storageError?.message || 'storage error'}`);
            }
          });
      }
    }
    return reading;
  }, [reloadLocalCounts]);

  const connectWifiAp = useCallback(() => {
    if (wifiApConnectPromiseRef.current) return wifiApConnectPromiseRef.current;
    const operation = (async () => {
      const deviceId = activeDeviceId;
      if (!deviceId || !isOwner) {
        throw new Error('Connect to your AquaSense ESP32 first.');
      }
      if (wifiPollTimerRef.current) {
        clearInterval(wifiPollTimerRef.current);
        wifiPollTimerRef.current = null;
      }
      setWifiApStatus('connecting');
      setWifiApError('');
      setSuggestionDismissed(true);
      try {
        let physicalDevice;
        if (await isAquaSenseWifiConnected()) {
          physicalDevice = await getAquaSenseWifiJson('/api/v1/device', { timeoutMs: 5000 });
        } else {
          physicalDevice = await connectToAquaSenseWifi();
        }
        if (String(physicalDevice?.device_id || '').toLowerCase() !== String(deviceId).toLowerCase()) {
          throw new Error('The connected Wi-Fi network belongs to a different ESP32.');
        }
        if (activeDeviceIdRef.current !== deviceId) {
          throw new Error('The selected AquaSense device changed during Wi-Fi connection.');
        }
        await pollWifiApOnce(deviceId);
        setWifiApStatus('connected');
        setWifiApError('');
        wifiPollTimerRef.current = setInterval(() => {
          void pollWifiApOnce(deviceId).catch(async (pollError) => {
            if (activeDeviceIdRef.current !== deviceId) return;
            if (wifiPollTimerRef.current) {
              clearInterval(wifiPollTimerRef.current);
              wifiPollTimerRef.current = null;
            }
            setWifiApStatus('error');
            setWifiApError(pollError?.message || 'The direct ESP32 Wi-Fi connection was lost.');
            setWifiApSensorValid(false);
            await disconnectAquaSenseWifi();
          });
        }, 2000);
      } catch (connectionError) {
        if (wifiPollTimerRef.current) {
          clearInterval(wifiPollTimerRef.current);
          wifiPollTimerRef.current = null;
        }
        await disconnectAquaSenseWifi();
        setWifiApStatus('error');
        setWifiApError(connectionError?.message || 'Could not connect to AquaSense Wi-Fi.');
        throw connectionError;
      }
    })();
    const tracked = operation.finally(() => {
      if (wifiApConnectPromiseRef.current === tracked) wifiApConnectPromiseRef.current = null;
    });
    wifiApConnectPromiseRef.current = tracked;
    return tracked;
  }, [activeDeviceId, isOwner, offlineModeEnabled, pollWifiApOnce, setOfflineModeEnabled]);

  const disconnectWifiAp = useCallback(async () => {
    if (wifiPollTimerRef.current) {
      clearInterval(wifiPollTimerRef.current);
      wifiPollTimerRef.current = null;
    }
    await disconnectAquaSenseWifi();
    if (mountedRef.current) {
      setWifiApStatus('disconnected');
      setWifiApSensorValid(false);
      setWifiApError('');
    }
  }, []);

  const connectBle = useCallback(() => {
    if (bleConnectPromiseRef.current) return bleConnectPromiseRef.current;
    const operation = (async () => {
    const deviceId = activeDeviceId;
    if (!deviceId) throw new Error('Select an authorized device before connecting over Bluetooth.');
    if (bleConnecting.current) return;
    if (isBleConnected() && turbiditySubRef.current) {
      setBleStatus('connected');
      return;
    }

    clearReconnectTimer();
    bleConnecting.current = true;
    manualBleDisconnect.current = false;
    bleAutoReconnectRef.current = true;
    setBleStatus('connecting');
    setDeviceLinkState(null);
    setBleError('');
    setSuggestionDismissed(true);

    try {
      await connectDevice();
      if (!bleAdapterSubRef.current) {
        bleAdapterSubRef.current = subscribeBleAdapterState((state) => {
          bleAdapterPoweredOnRef.current = state === 'PoweredOn';
          bleAdapterStateHandlerRef.current?.(state);
        });
      }
      const chars = await getAvailableCharacteristics();
      if (!chars.includes(BLE_TURBIDITY.toLowerCase())) {
        throw new Error('ESP32 firmware does not expose BLE live turbidity monitoring. Flash the updated firmware.');
      }
      await verifyBleDeviceIdentity(deviceId);
      if (activeDeviceIdRef.current !== deviceId) {
        throw new Error('The selected device changed while Bluetooth was connecting.');
      }
      bleBoundDeviceIdRef.current = deviceId;

      await cleanupBleSubscriptions();

      // Read initial snapshot values before subscribing to live notifications.
      try {
        const initialTurb = await readBleCharacteristic(BLE_TURBIDITY);
        handleIncomingTurbidity(initialTurb);
      } catch {
        // Live notifications will deliver readings shortly.
      }
      if (chars.includes(BLE_CYCLE.toLowerCase())) {
        try {
          const initialCycle = await readBleCharacteristic(BLE_CYCLE);
          handleIncomingCycleState(initialCycle);
        } catch {
          // Cycle state will update on next event.
        }
      }
      if (chars.includes(BLE_MODE.toLowerCase())) {
        try {
          await readBleCharacteristic(BLE_MODE);
        } catch {
          // Mode characteristic is informational.
        }
      }

      turbiditySubRef.current = await subscribeBleCharacteristic(BLE_TURBIDITY, handleIncomingTurbidity);
      if (chars.includes(BLE_CYCLE.toLowerCase())) {
        cycleSubRef.current = await subscribeBleCharacteristic(BLE_CYCLE, handleIncomingCycleState);
      }
      if (chars.includes(BLE_STATUS.toLowerCase())) {
        statusSubRef.current = await subscribeBleStatus(handleIncomingDeviceState);
        try {
          await writeBleCommand('PING');
        } catch {
          // Status is informational; sensor notifications remain available.
        }
      }

      if (isOwner) {
        try {
          await authorizeBleAdminSession(deviceId);
          await writeBleCommand(`TIME|${Math.floor(Date.now() / 1000)}`);
        } catch (timeSyncError) {
          console.info('[BLE] Admin clock sync unavailable:', timeSyncError?.message || timeSyncError);
        }
      }

      reconnectAttemptsRef.current = 0;
      if (mountedRef.current) {
        setBleHeartbeatAt(new Date());
        setBleStatus('connected');
        setBleError('');
      }
    } catch (e) {
      bleBoundDeviceIdRef.current = '';
      await cleanupBleSubscriptions();
      await disconnectDevice().catch(() => {});
      if (mountedRef.current && activeDeviceIdRef.current === deviceId) {
        bleErrorDeviceIdRef.current = deviceId;
        setBleStatus('error');
        setBleError(e?.message || 'Could not connect to ESP32-S3 via Bluetooth.');
      }
      throw e;
    } finally {
      bleConnecting.current = false;
    }
    })();
    const tracked = operation.finally(() => {
      if (bleConnectPromiseRef.current === tracked) bleConnectPromiseRef.current = null;
    });
    bleConnectPromiseRef.current = tracked;
    return tracked;
  }, [activeDeviceId, cleanupBleSubscriptions, clearReconnectTimer, handleIncomingCycleState, handleIncomingDeviceState, handleIncomingTurbidity, isOwner]);

  const scheduleBleReconnect = useCallback((reason = '') => {
    if (!mountedRef.current) return;
    const retryStatus = getBleReconnectStatus({
      autoReconnect: bleAutoReconnectRef.current,
      manualDisconnect: manualBleDisconnect.current,
      adapterPoweredOn: bleAdapterPoweredOnRef.current,
      attempts: reconnectAttemptsRef.current,
    });
    if (retryStatus !== 'reconnecting') {
      clearReconnectTimer();
      setBleStatus(retryStatus);
      if (reason) setBleError(reason);
      return;
    }

    if (reason) setBleError(reason);
    if (reconnectTimerRef.current) {
      setBleStatus('reconnecting');
      return;
    }

    const attempt = reconnectAttemptsRef.current;
    const delayMs = getBleReconnectDelay(attempt);
    if (delayMs === null) {
      setBleStatus('error');
      return;
    }
    reconnectAttemptsRef.current += 1;
    setBleStatus('reconnecting');
    reconnectTimerRef.current = setTimeout(() => {
      reconnectTimerRef.current = null;
      if (!mountedRef.current || manualBleDisconnect.current || !bleAutoReconnectRef.current) return;
      void connectBle().catch(() => {
        if (mountedRef.current && bleAutoReconnectRef.current && !manualBleDisconnect.current) {
          scheduleBleReconnectRef.current?.();
        }
      });
    }, delayMs);
  }, [clearReconnectTimer, connectBle]);
  useEffect(() => {
    scheduleBleReconnectRef.current = (reason = '') => scheduleBleReconnect(reason);
  }, [scheduleBleReconnect]);
  useEffect(() => {
    bleAdapterStateHandlerRef.current = (state) => {
      if (state === 'PoweredOn') {
        if (bleAutoReconnectRef.current && !manualBleDisconnect.current && !isBleConnected()) {
          scheduleBleReconnect();
        }
        return;
      }

      bleAdapterPoweredOnRef.current = false;
      void disableOfflineModeAfterBleLoss(state === 'Unauthorized'
        ? 'Bluetooth permission is unavailable. Offline Mode has been turned off. Re-enable Nearby devices permission in Android Settings.'
        : state === 'Unsupported'
          ? 'This device does not support Bluetooth Low Energy. Offline Mode has been turned off.'
          : 'Bluetooth is turned off. Offline Mode has been turned off.');
    };
  }, [disableOfflineModeAfterBleLoss, scheduleBleReconnect]);

  const disconnectBle = useCallback(async () => {
    manualBleDisconnect.current = true;
    bleAutoReconnectRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
    bleBoundDeviceIdRef.current = '';
    await cleanupBleSubscriptions();
    await disconnectDevice().catch(() => {});
    if (mountedRef.current) {
      setBleStatus('disconnected');
      resetLiveBleReadings();
      setBleError('');
    }
  }, [cleanupBleSubscriptions, clearReconnectTimer, resetLiveBleReadings]);

  // Offline Mode reconnects through the ESP32's own Wi-Fi access point, never BLE.
  useEffect(() => {
    const deviceId = activeDeviceId;
    if (!offlineModeEnabled || !deviceId || !isOwner) {
      offlineModeConnectAttemptRef.current = '';
      if (!offlineModeEnabled) void disconnectWifiAp();
      return undefined;
    }
    if (wifiApStatus === 'connected' || wifiApStatus === 'connecting' || wifiApStatus === 'error') return undefined;
    if (offlineModeConnectAttemptRef.current === deviceId) return undefined;

    offlineModeConnectAttemptRef.current = deviceId;
    void connectWifiAp()
      .catch(async (connectionError) => {
        if (activeDeviceIdRef.current !== deviceId) return;
        const reason = connectionError?.message || 'AquaSense Wi-Fi is temporarily unavailable.';
        console.warn('[Offline Mode] Direct Wi-Fi connection failed:', reason);
      })
      .finally(() => {
        if (offlineModeConnectAttemptRef.current === deviceId) offlineModeConnectAttemptRef.current = '';
      });
    return undefined;
  }, [activeDeviceId, connectWifiAp, disconnectWifiAp, isOwner, offlineModeEnabled, setOfflineModeEnabled, wifiApStatus]);

  const clearLocalHistory = useCallback(async () => {
    if (!activeDeviceId) return 0;
    const deleted = await clearOfflineReadings(activeDeviceId);
    if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) {
      setOfflineReadings([]);
      setWifiApReadings([]);
      setRealtimeReadings([]);
      setSnapshot((current) => ({ ...current, readings: [] }));
      await reloadLocalCounts();
    }
    return deleted;
  }, [activeDeviceId, reloadLocalCounts]);

  const deleteLocalReading = useCallback(async (readingId) => {
    if (!activeDeviceId) return 0;
    const result = await deleteOfflineReading(activeDeviceId, readingId);
    if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) {
      setOfflineReadings(result.readings);
      setWifiApReadings((rows) => rows.filter((row) => String(row.device_reading_id || row.id) !== String(readingId)));
      setRealtimeReadings((rows) => rows.filter((row) => String(row.device_reading_id || row.id) !== String(readingId)));
      setSnapshot((current) => ({ ...current, readings: current.readings.filter((row) => String(row.device_reading_id || row.id) !== String(readingId)) }));
      await reloadLocalCounts();
    }
    return result.deleted;
  }, [activeDeviceId, reloadLocalCounts]);

  const markLocalAlertRead = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    const next = await markOfflineAlertRead(activeDeviceId, alertId);
    if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) setOfflineAlerts(next);
  }, [activeDeviceId]);

  const markAllLocalAlertsRead = useCallback(async () => {
    if (!activeDeviceId) return;
    const next = await markAllOfflineAlertsRead(activeDeviceId);
    if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) setOfflineAlerts(next);
  }, [activeDeviceId]);

  const clearLocalAlert = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    const next = await clearOfflineAlert(activeDeviceId, alertId);
    if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) setOfflineAlerts(next);
  }, [activeDeviceId]);

  const dismissBleSuggestion = useCallback(() => setSuggestionDismissed(true), []);
  const clearCycleNotification = useCallback(() => setCycleNotification(null), []);

  // Disconnect the previous physical device and load only the newly selected device's cache.
  useEffect(() => {
    const deviceId = activeDeviceId;
    requestEpoch.current.invalidate();
    void disconnectWifiAp();
    bleBoundDeviceIdRef.current = '';
    syncDeviceIdRef.current = deviceId;
    previousDeviceOnlineRef.current = null;
    prevCycleStateRef.current = null;
    lastAlertStatusRef.current = null;
    sensorAlertStateRef.current = null;
    bleAutoReconnectRef.current = false;
    manualBleDisconnect.current = true;
    reconnectAttemptsRef.current = 0;
    clearReconnectTimer();
    void cleanupBleSubscriptions();
    void disconnectDevice().catch(() => {});

    Promise.resolve().then(() => {
      setWifiApReadings([]);
      setWifiApLastReceivedAt(null);
      setWifiApCycleState(null);
      setSnapshot({ device: null, readings: [] });
      errorDeviceIdRef.current = deviceId;
      lastSyncedDeviceIdRef.current = deviceId;
      bleErrorDeviceIdRef.current = deviceId;
      setError(deviceSelectionError || '');
      setLastSyncedAt(null);
      backendDeviceIdRef.current = deviceId;
      loadingDeviceIdRef.current = deviceId;
      countDeviceIdRef.current = deviceId;
      setBackendStatus(!isBackendConfigured ? 'unconfigured' : deviceId ? 'connecting' : 'unselected');
      setLoading(Boolean(deviceId || deviceLoading));
      setBleStatus('disconnected');
      setBleError('');
      setWifiApStatus('disconnected');
      setWifiApError('');
      setWifiApSensorValid(false);
      resetLiveBleReadings();
      setOfflineReadings([]);
      setOfflineAlerts([]);
      setUnsyncedCount(0);
      setSyncStatus('idle');
      setSyncError('');
      setLastCloudSyncAt(null);
      setDeviceStatusReady(false);
      previousDeviceOnlineRef.current = null;
      void reloadLocalCounts();
    });

    if (!deviceId) return undefined;
    let active = true;
    void getLastKnownDeviceOnline(deviceId)
      .then((previous) => {
        if (!active || activeDeviceIdRef.current !== deviceId) return;
        previousDeviceOnlineRef.current = previous;
        setDeviceStatusReady(true);
      })
      .catch((storageError) => {
        console.warn('[Alerts] Could not restore device status:', storageError);
        if (active && activeDeviceIdRef.current === deviceId) setDeviceStatusReady(true);
      });
    return () => { active = false; };
  }, [
    activeDeviceId,
    deviceLoading,
    deviceSelectionError,
    clearReconnectTimer,
    cleanupBleSubscriptions,
    reloadLocalCounts,
    resetLiveBleReadings,
    disconnectWifiAp,
  ]);

  // Clean up BLE and asynchronous work when the provider unmounts.
  useEffect(() => {
    mountedRef.current = true;
    const epoch = requestEpoch.current;
    return () => {
      mountedRef.current = false;
      epoch.invalidate();
      bleAutoReconnectRef.current = false;
      bleBoundDeviceIdRef.current = '';
      clearReconnectTimer();
      void cleanupBleSubscriptions();
      bleAdapterSubRef.current?.remove();
      bleAdapterSubRef.current = null;
      bleAdapterPoweredOnRef.current = false;
      void disconnectDevice().catch(() => {});
      void disconnectWifiAp();
    };
  }, [cleanupBleSubscriptions, clearReconnectTimer, disconnectWifiAp]);

  // Listen for unexpected BLE disconnections and schedule bounded auto-reconnection.
  useEffect(() => {
    return subscribeBleDisconnect((_deviceId, interrupted, disconnectErr) => {
      void cleanupBleSubscriptions();
      if (!mountedRef.current) return;
      bleBoundDeviceIdRef.current = '';
      if (manualBleDisconnect.current) {
        setBleStatus('disconnected');
        resetLiveBleReadings();
        setBleError('');
        return;
      }

      void disableOfflineModeAfterBleLoss(
        interrupted
          ? (disconnectErr?.message || 'Bluetooth connection to ESP32-S3 was lost. Offline Mode has been turned off.')
          : 'ESP32-S3 Bluetooth disconnected. Offline Mode has been turned off.'
      );
    });
  }, [cleanupBleSubscriptions, disableOfflineModeAfterBleLoss, resetLiveBleReadings]);

  // Refresh the ESP32's Wi-Fi/MQTT state without changing the existing sensor payload.
  useEffect(() => {
    if (bleStatus !== 'connected') return undefined;
    const timer = setInterval(() => {
      if (isBleConnected()) {
        void writeBleCommand('PING').catch(() => {});
      } else {
        void disableOfflineModeAfterBleLoss('Bluetooth connection to ESP32-S3 was lost. Offline Mode has been turned off.');
      }
    }, 15000);
    return () => clearInterval(timer);
  }, [bleStatus, disableOfflineModeAfterBleLoss]);

  // Periodic clock tick for freshness calculations + automatic sync checks when unsynced records exist.
  useEffect(() => {
    const intervalMs = wifiApStatus === 'connected' ? 4000 : 15000;
    const timer = setInterval(() => {
      setNowMs(Date.now());
      if (!offlineModeEnabled && isOwner && unsyncedCount > 0 && isBackendConfigured) {
        void syncOfflineData({ silent: true });
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [wifiApStatus, offlineModeEnabled, isOwner, syncOfflineData, unsyncedCount]);

  // Recheck the direct ESP32 Wi-Fi link when the app returns to the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNowMs(Date.now());
        if (offlineModeEnabled && wifiApStatus === 'connected') {
          void isAquaSenseWifiConnected().then((connected) => {
            if (!connected) {
              setWifiApStatus('error');
              setWifiApError('The direct ESP32 Wi-Fi connection was closed while AquaSense was in the background.');
              void disconnectWifiAp();
            }
          });
        }
        if (!offlineModeEnabled) void refresh();
        if (!offlineModeEnabled && isOwner && unsyncedCount > 0) {
          void syncOfflineData({ silent: true });
        }
      }
    });
    return () => sub.remove();
  }, [disconnectWifiAp, isOwner, offlineModeEnabled, refresh, setOfflineModeEnabled, syncOfflineData, unsyncedCount, wifiApStatus]);

  // Existing Supabase polling + realtime subscription.
  useEffect(() => {
    let active = true;
    const initial = offlineModeEnabled ? null : setTimeout(() => { void refresh(); }, 0);
    const timer = offlineModeEnabled ? null : setInterval(() => { void refresh(); }, refreshMs);
    if (offlineModeEnabled || !activeDeviceId || !supabase) {
      return () => {
        active = false;
        if (initial) clearTimeout(initial);
        if (timer) clearInterval(timer);
      };
    }

    const channel = supabase.channel(`sensor-readings-${activeDeviceId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'sensor_readings',
        filter: `device_id=eq.${activeDeviceId}`,
      }, ({ new: row }) => {
        if (!active
            || activeDeviceIdRef.current !== activeDeviceId
            || !row
            || String(row.device_id).toLowerCase() !== activeDeviceId
            || row.data_source !== 'physical_sensor') return;

        setRealtimeReadings((current) => mergeSensorReadings(current, [row]));
        void cacheCloudReadings(activeDeviceId, [row])
          .then(() => {
            if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) {
              void reloadLocalCounts();
            }
          })
          .catch((cacheError) => {
            if (mountedRef.current && activeDeviceIdRef.current === activeDeviceId) {
              setSyncStatus('error');
              setSyncError(`Could not cache a cloud sensor reading: ${cacheError?.message || 'storage error'}`);
            }
          });

        setLastSyncedAt(new Date());
        lastSyncedDeviceIdRef.current = activeDeviceId;
        setScopedBackendStatus(activeDeviceId, 'connected');
      })
      .subscribe((status) => {
        if (!active) return;
        if (status === 'SUBSCRIBED') setScopedBackendStatus(activeDeviceId, 'connected');
        else if (status === 'CLOSED') setScopedBackendStatus(activeDeviceId, 'disconnected');
        else {
          setScopedBackendStatus(activeDeviceId, (current) => (
            current === 'connected' ? 'reconnecting' : 'connecting'
          ));
        }
      });

    return () => {
      active = false;
      if (initial) clearTimeout(initial);
      if (timer) clearInterval(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [activeDeviceId, refresh, refreshMs, reloadLocalCounts, setScopedBackendStatus]);

  const scopedSnapshot = useMemo(
    () => {
      const snapshotMatchesDevice = String(snapshot.device?.id || '').toLowerCase() === activeDeviceId;
      const assignedDeviceMatches = String(activeDevice?.id || '').toLowerCase() === activeDeviceId;
      if (!snapshotMatchesDevice && !assignedDeviceMatches) {
        return { device: null, readings: [] };
      }

      return {
        ...snapshot,
        device: snapshotMatchesDevice ? snapshot.device : activeDevice,
        readings: mergeSensorReadings(
          snapshotMatchesDevice ? filterDeviceRecords(snapshot.readings, activeDeviceId) : [],
          filterDeviceRecords(realtimeReadings, activeDeviceId),
        ),
      };
    },
    [activeDevice, activeDeviceId, realtimeReadings, snapshot],
  );
  const scopedBleReadings = filterDeviceRecords(bleReadings, activeDeviceId);
  const scopedWifiApReadings = filterDeviceRecords(wifiApReadings, activeDeviceId);
  const scopedOfflineReadings = filterDeviceRecords(offlineReadings, activeDeviceId);
  const scopedOfflineAlerts = filterDeviceRecords(offlineAlerts, activeDeviceId);
  const scopedBleCycleState = bleCycleState?.device_id === activeDeviceId ? bleCycleState : null;
  const scopedCycleNotification = cycleNotification?.device_id === activeDeviceId ? cycleNotification : null;
  const bleActiveForDevice = Boolean(
    activeDeviceId
    && bleStatus === 'connected'
  );
  const effectiveBackendStatus = offlineModeEnabled
    ? 'offline'
    : !isBackendConfigured
      ? 'unconfigured'
      : activeDeviceId ? backendStatus : 'unselected';
  const visibleLoading = deviceLoading || Boolean(activeDeviceId && loading);
  const visibleError = deviceSelectionError || error;
  const visibleSyncStatus = activeDeviceId ? syncStatus : 'idle';
  const visibleSyncError = activeDeviceId ? syncError : '';
  const visibleUnsyncedCount = activeDeviceId ? unsyncedCount : 0;
  const visibleLastCloudSyncAt = activeDeviceId ? lastCloudSyncAt : null;
  const visibleLastSyncedAt = activeDeviceId ? lastSyncedAt : null;
  const visibleBleError = activeDeviceId ? bleError : '';

  // Trigger sync as soon as Supabase transitions to connected and there are unsynced offline records.
  useEffect(() => {
    if (offlineModeEnabled || !isOwner || effectiveBackendStatus !== 'connected' || visibleUnsyncedCount <= 0) return undefined;
    const timer = setTimeout(() => { void syncOfflineData({ silent: true }); }, 0);
    return () => clearTimeout(timer);
  }, [effectiveBackendStatus, isOwner, offlineModeEnabled, syncOfflineData, visibleUnsyncedCount]);

  const cloudReadings = useMemo(
    () => mergeSensorReadings(
      filterDeviceRecords(scopedSnapshot.readings, activeDeviceId),
      filterDeviceRecords(realtimeReadings, activeDeviceId),
    ),
    [activeDeviceId, realtimeReadings, scopedSnapshot.readings],
  );
  const cloudLatest = cloudReadings[0] || null;
  const cloudActivity = useMemo(
    () => getDeviceActivity(scopedSnapshot.device, cloudLatest, nowMs),
    [scopedSnapshot.device, cloudLatest, nowMs],
  );
  const wifiOnline = effectiveBackendStatus === 'connected' && cloudActivity.isOnline;

  const connectionMode = useMemo(() => {
    // Direct ESP32 Wi-Fi is the only active monitoring source.
    if (offlineModeEnabled && wifiApStatus === 'connected') return 'wifi_ap_offline';
    if (!offlineModeEnabled && effectiveBackendStatus === 'connected') return 'wifi_online';
    return 'disconnected';
  }, [effectiveBackendStatus, offlineModeEnabled, wifiApStatus]);

  // Keep one merged timeline across Wi-Fi, BLE, cached, and offline readings.
  // Switching connection modes must not replace the graph's data source.
  const activeReadings = useMemo(
    () => mergeSensorReadings(
      scopedOfflineReadings,
      scopedSnapshot.readings,
      scopedBleReadings,
      scopedWifiApReadings,
    ),
    [scopedBleReadings, scopedOfflineReadings, scopedSnapshot.readings, scopedWifiApReadings],
  );
  const activeLatest = activeReadings[0] || null;
  const activeActivity = useMemo(() => {
    if (connectionMode === 'wifi_ap_offline') {
      const fresh = Boolean(wifiApLastReceivedAt && nowMs - wifiApLastReceivedAt.getTime() < 10000);
      return { lastSeen: wifiApLastReceivedAt, isOnline: wifiApStatus === 'connected' && fresh };
    }
    if (connectionMode === 'bluetooth_offline') {
      const lastBeat = bleHeartbeatAt || bleLastReceivedAt;
      const fresh = Boolean(lastBeat && nowMs - lastBeat.getTime() < 20000);
      return { lastSeen: bleLastReceivedAt || lastBeat, isOnline: bleStatus === 'connected' && fresh };
    }
    return cloudActivity;
  }, [bleHeartbeatAt, bleLastReceivedAt, bleStatus, cloudActivity, connectionMode, nowMs, wifiApLastReceivedAt, wifiApStatus]);

  const deviceOnlineKnown = (wifiApStatus === 'connected' && Boolean(wifiApLastReceivedAt))
    || (bleActiveForDevice && Boolean(bleHeartbeatAt))
    || (effectiveBackendStatus === 'connected' && Boolean(scopedSnapshot.device?.last_seen));
  const deviceIsOnline = Boolean(activeDeviceId && (activeActivity.isOnline || cloudActivity.isOnline));

  useEffect(() => {
    if (!activeDeviceId || !deviceOnlineKnown || !deviceStatusReady) return;
    const previous = previousDeviceOnlineRef.current;
    if (previous !== null && previous !== deviceIsOnline) {
      const eventType = deviceIsOnline ? 'device_online' : 'device_offline';
      void recordAlertEvent(activeDeviceId, eventType, `device-${deviceIsOnline ? 'online' : 'offline'}:${newOperationId()}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save device status alert:', alertError));
    }
    previousDeviceOnlineRef.current = deviceIsOnline;
    void saveLastKnownDeviceOnline(activeDeviceId, deviceIsOnline)
      .catch((storageError) => console.warn('[Alerts] Could not save device status:', storageError));
  }, [activeDeviceId, deviceIsOnline, deviceOnlineKnown, deviceStatusReady, reloadLocalCounts]);

  const deviceConnectionStatus = wifiApStatus === 'connected'
    ? 'wifi_ap_connected'
    : wifiOnline
      ? 'cloud_online'
      : 'offline';

  const sensorStatus = connectionMode === 'wifi_ap_offline'
    ? (wifiApSensorValid ? 'valid' : 'invalid')
    : connectionMode === 'bluetooth_offline'
      ? (bleSensorValid ? 'valid' : (bleSensorFault ? bleSensorFault.toLowerCase().replace(/\s+/g, '_') : 'invalid'))
      : (activeLatest ? (hasValidRawAdc(activeLatest) ? 'valid' : 'invalid') : 'waiting');

  useEffect(() => {
    if (connectionMode !== 'wifi_online' || !activeDeviceId || !activeLatest) return;
    const uncalibrated = !hasValidRawAdc(activeLatest);
    const nextSensorAlertState = uncalibrated ? 'uncalibrated' : 'valid';
    const alertTransition = getSensorAlertTransition(sensorAlertStateRef.current, nextSensorAlertState);
    sensorAlertStateRef.current = alertTransition.nextState;
    if (alertTransition.recordUncalibrated) {
      void recordSensorUncalibratedAlert(activeDeviceId, `sensor-uncalibrated:${newOperationId()}`)
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not save calibration alert:', alertError));
    }
    if (alertTransition.resolveUncalibrated) {
      void resolveSensorUncalibratedAlerts(activeDeviceId, { syncCloud: true, isOwner })
        .then(() => reloadLocalCounts())
        .catch((alertError) => console.warn('[Alerts] Could not resolve calibration alerts:', alertError));
    }
  }, [activeDeviceId, activeLatest, connectionMode, isOwner, reloadLocalCounts]);

  const cloudConnectionStatus = visibleSyncStatus === 'syncing'
    ? 'synchronizing'
    : effectiveBackendStatus;

  const suggestBluetooth = false;

  const value = useMemo(() => ({
    ...scopedSnapshot,
    activeDeviceId,
    isOwner,
    offlineModeEnabled,
    offlineModeLoading,
    sensorCalibration,
    sensorCalibrationLoading,
    sensorCalibrationError,
    saveSensorCalibrationDraftSettings,
    saveSensorCalibrationSettings,
    clearSensorCalibrationSettings,
    loading: visibleLoading,
    error: visibleError,
    refresh,
    clearLiveSensorReadings,
    withOfflineSyncPaused,
    lastSyncedAt: visibleLastSyncedAt,
    backendStatus: effectiveBackendStatus,
    // Connection state management
    connectionMode,
    deviceConnectionStatus,
    sensorStatus,
    cloudConnectionStatus,
    wifiOnline,
    activeReadings,
    activeLatest,
    activeActivity,
    // Direct ESP32 Wi-Fi Access Point Offline state & actions
    wifiApStatus,
    wifiApError,
    wifiApReadings: scopedWifiApReadings,
    wifiApSensorValid,
    wifiApLastReceivedAt,
    wifiApCycleState: wifiApCycleState?.device_id === activeDeviceId ? wifiApCycleState : null,
    connectWifiAp,
    disconnectWifiAp,
    // BLE is retained only for legacy provisioning compatibility.
    bleStatus: bleActiveForDevice ? bleStatus : 'disconnected',
    bleError: visibleBleError,
    deviceLinkState: deviceLinkState?.device_id === activeDeviceId ? deviceLinkState : null,
    bleReadings: scopedBleReadings,
    bleSensorValid: bleActiveForDevice && bleSensorValid,
    bleSensorFault: bleActiveForDevice ? bleSensorFault : '',
    bleLastReceivedAt: bleActiveForDevice ? bleLastReceivedAt : null,
    bleHeartbeatAt: bleActiveForDevice ? bleHeartbeatAt : null,
    bleCycleState: scopedBleCycleState,
    cycleNotification: scopedCycleNotification,
    clearCycleNotification,
    connectBle,
    disconnectBle,
    suggestBluetooth,
    dismissBleSuggestion,
    // Offline history & synchronization
    offlineReadings: scopedOfflineReadings,
    offlineAlerts: scopedOfflineAlerts,
    clearLocalHistory,
    deleteLocalReading,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
    unsyncedCount: visibleUnsyncedCount,
    syncStatus: visibleSyncStatus,
    syncError: visibleSyncError,
    lastCloudSyncAt: visibleLastCloudSyncAt,
    syncOfflineData,
  }), [
    scopedSnapshot, activeDeviceId, isOwner, offlineModeEnabled, offlineModeLoading, sensorCalibration, sensorCalibrationLoading,
    sensorCalibrationError, saveSensorCalibrationDraftSettings, saveSensorCalibrationSettings,
    clearSensorCalibrationSettings, visibleLoading, visibleError, refresh, clearLiveSensorReadings, withOfflineSyncPaused, visibleLastSyncedAt,
    connectionMode, deviceConnectionStatus, sensorStatus, cloudConnectionStatus, effectiveBackendStatus,
    wifiOnline, activeReadings, activeLatest, activeActivity,
    wifiApStatus, wifiApError, scopedWifiApReadings, wifiApSensorValid, wifiApLastReceivedAt, wifiApCycleState, connectWifiAp, disconnectWifiAp,
    bleStatus, bleActiveForDevice, visibleBleError, deviceLinkState, scopedBleReadings, bleSensorValid, bleSensorFault,
    bleLastReceivedAt, bleHeartbeatAt, scopedBleCycleState, scopedCycleNotification, clearCycleNotification,
    connectBle, disconnectBle, suggestBluetooth, dismissBleSuggestion,
    scopedOfflineReadings, scopedOfflineAlerts, clearLocalHistory, deleteLocalReading, markLocalAlertRead,
    markAllLocalAlertsRead, clearLocalAlert,
    visibleUnsyncedCount, visibleSyncStatus, visibleSyncError, visibleLastCloudSyncAt, syncOfflineData,
  ]);

  return (
    <AquasenseContext.Provider value={value}>
      {children}
    </AquasenseContext.Provider>
  );
}

export function useAquasense() {
  const value = useContext(AquasenseContext);
  if (!value) throw new Error('useAquasense must be used inside AquasenseProvider.');
  return value;
}
