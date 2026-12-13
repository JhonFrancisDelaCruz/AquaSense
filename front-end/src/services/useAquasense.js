import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  clearOfflineAlert,
  clearOfflineReadings,
  deleteOfflineReading,
  getLastKnownDeviceOnline,
  getOfflineAlerts,
  getOfflineCycles,
  getOfflineReadings,
  markAllOfflineAlertsRead,
  markOfflineAlertRead,
  saveLastKnownDeviceOnline,
  saveOfflineReading,
  upsertOfflineCycle,
} from './offlineStorage';
import { recordAlertEvent } from './alertEvents';
import { useDevice } from './deviceContext';
import { filterDeviceRecords } from './deviceScope';
import { mergeSensorReadings } from './sensorReadings';
import { normalizeClarityPercentage, normalizeNtuValue } from './ntuMeasurements';
import {
  connectToAquaSenseWifi,
  disconnectAquaSenseWifi,
  getAquaSenseSensorSettings,
  getAquaSenseWifiJson,
  newOperationId,
  probeAquaSenseDevice,
  updateAquaSenseSensorSettings,
} from './esp32Wifi';

const AquasenseContext = createContext(null);
const MAX_READINGS_IN_MEMORY = 200;
const POLL_INTERVAL_MS = 2000;
const RETRY_INTERVAL_MS = 5000;
const PERSIST_INTERVAL_MS = 5000;
const SENSOR_SETTINGS_KEY = 'aquasense.sensorSettings.v1';
const DEFAULT_SENSOR_SETTINGS = { clearNtu: 100, muddyNtu: 500 };

export function AquasenseProvider({ children }) {
  const {
    activeDevice,
    activeDeviceId,
    loading: deviceLoading,
    error: deviceSelectionError,
    refreshSelectedDevice,
  } = useDevice();

  const [wifiApStatus, setWifiApStatus] = useState('disconnected'); // 'disconnected' | 'connecting' | 'connected' | 'error'
  const [wifiApError, setWifiApError] = useState('');
  const [wifiApReadings, setWifiApReadings] = useState([]);
  const [wifiApSensorValid, setWifiApSensorValid] = useState(false);
  const [wifiApLastReceivedAt, setWifiApLastReceivedAt] = useState(null);
  const [wifiApCycleState, setWifiApCycleState] = useState(null);

  const [offlineReadings, setOfflineReadings] = useState([]);
  const [offlineAlerts, setOfflineAlerts] = useState([]);
  const [deviceStatusReady, setDeviceStatusReady] = useState(false);
  const [sensorSettings, setSensorSettings] = useState(DEFAULT_SENSOR_SETTINGS);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const mountedRef = useRef(true);
  const activeDeviceIdRef = useRef(activeDeviceId);
  const previousDeviceOnlineRef = useRef(null);
  const wifiPollTimerRef = useRef(null);
  const wifiRetryTimerRef = useRef(null);
  const wifiApConnectPromiseRef = useRef(null);
  const wifiLastPersistMsRef = useRef(0);
  const startPollingLoopRef = useRef(null);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  const clearTimers = useCallback(() => {
    if (wifiPollTimerRef.current) {
      clearInterval(wifiPollTimerRef.current);
      wifiPollTimerRef.current = null;
    }
    if (wifiRetryTimerRef.current) {
      clearInterval(wifiRetryTimerRef.current);
      wifiRetryTimerRef.current = null;
    }
  }, []);

  const reloadLocalData = useCallback(async () => {
    const deviceId = activeDeviceIdRef.current;
    if (!deviceId) {
      if (mountedRef.current) {
        setOfflineReadings([]);
        setOfflineAlerts([]);
      }
      return;
    }
    try {
      const [readings, alerts] = await Promise.all([
        getOfflineReadings(deviceId),
        getOfflineAlerts(deviceId),
      ]);
      if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return;
      setOfflineReadings(readings);
      setOfflineAlerts(alerts);
    } catch (storageError) {
      console.warn('[Storage] Could not load local data:', storageError?.message || storageError);
    }
  }, []);

  const pollWifiApOnce = useCallback(async (deviceId) => {
    const [reading, status, cycle] = await Promise.all([
      getAquaSenseWifiJson('/api/v1/readings/current', { deviceId, timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/status', { timeoutMs: 5000 }),
      getAquaSenseWifiJson('/api/v1/cycles', { timeoutMs: 5000 }),
    ]);
    if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return null;
    if (status?.connected !== true || status?.wifi_ap !== true) {
      throw new Error('The ESP32 Wi-Fi access point is no longer available.');
    }

    const ntuValue = normalizeNtuValue(reading?.ntu_value);
    const receivedAt = new Date();
    setNowMs(receivedAt.getTime());
    setWifiApLastReceivedAt(receivedAt);
    setWifiApSensorValid(reading?.valid === true && ntuValue !== null);
    setWifiApCycleState(cycle && typeof cycle === 'object' ? { ...cycle, device_id: deviceId } : null);

    // Sync local filtration cycle history from the ESP32's persisted cycle state.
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
        initial_turbidity: existing?.initial_turbidity ?? normalizeNtuValue(cycle.initial_ntu),
        final_turbidity: existing?.final_turbidity ?? normalizeNtuValue(cycle.final_ntu),
        measurement_unit: 'ntu',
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

    if (ntuValue !== null) {
      const epoch = Number(reading.created_at_epoch);
      const createdAt = Number.isFinite(epoch) && epoch > 1700000000
        ? new Date(epoch * 1000).toISOString()
        : receivedAt.toISOString();
      const statuses = ['Good', 'Warning', 'Poor', 'Uncalibrated'];
      const waterStatus = statuses.includes(reading.water_status) ? reading.water_status : 'Uncalibrated';
      const readingId = newOperationId();
      const row = {
        id: `wifi-ap:${readingId}`,
        device_reading_id: readingId,
        device_id: deviceId,
        ntu_value: ntuValue,
        ...(Number.isInteger(Number(reading?.raw_adc)) && Number(reading.raw_adc) >= 0 && Number(reading.raw_adc) <= 4095 ? { raw_adc: Number(reading.raw_adc) } : {}),
        clarity_percentage: normalizeClarityPercentage(reading?.clarity_percentage),
        water_status: waterStatus,
        created_at: createdAt,
        data_source: 'physical_sensor',
        source_mode: 'wifi_ap_offline',
      };
      setWifiApReadings((current) => mergeSensorReadings(current, [row]).slice(0, MAX_READINGS_IN_MEMORY));
      if (reading.valid === true && receivedAt.getTime() - wifiLastPersistMsRef.current >= PERSIST_INTERVAL_MS) {
        wifiLastPersistMsRef.current = receivedAt.getTime();
        void saveOfflineReading(row)
          .then(() => reloadLocalData())
          .catch((storageError) => {
            console.warn('[Storage] Could not save sensor reading:', storageError?.message || storageError);
          });
      }
    }
    return reading;
  }, [reloadLocalData]);

  const startPollingLoop = useCallback((deviceId) => {
    clearTimers();
    wifiPollTimerRef.current = setInterval(() => {
      void pollWifiApOnce(deviceId).catch((pollError) => {
        if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return;
        clearTimers();
        setWifiApStatus('error');
        setWifiApError(pollError?.message || 'The direct ESP32 Wi-Fi connection was lost.');
        setWifiApSensorValid(false);
        // Automatically retry probing the ESP32 AP in the background.
        wifiRetryTimerRef.current = setInterval(() => {
          void probeAquaSenseDevice(2500)
            .then((device) => {
              if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return;
              if (String(device?.device_id || '').toLowerCase() !== String(deviceId).toLowerCase()) return;
              return pollWifiApOnce(deviceId).then(() => {
                if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return;
                setWifiApStatus('connected');
                setWifiApError('');
                startPollingLoopRef.current?.(deviceId);
              });
            })
            .catch(() => {
              // Keep retrying silently while ESP32 is unreachable.
            });
        }, RETRY_INTERVAL_MS);
      });
    }, POLL_INTERVAL_MS);
  }, [clearTimers, pollWifiApOnce]);

  useEffect(() => {
    startPollingLoopRef.current = startPollingLoop;
  }, [startPollingLoop]);

  const probeAndStartPolling = useCallback(async (deviceId) => {
    if (!deviceId || activeDeviceIdRef.current !== deviceId) return false;
    try {
      const physicalDevice = await probeAquaSenseDevice(2500);
      if (String(physicalDevice?.device_id || '').toLowerCase() !== String(deviceId).toLowerCase()) {
        return false;
      }
      await pollWifiApOnce(deviceId);
      if (!mountedRef.current || activeDeviceIdRef.current !== deviceId) return false;
      void getAquaSenseSensorSettings({ deviceId })
        .then((settings) => {
          const clearNtu = Number(settings?.clear_ntu);
          const muddyNtu = Number(settings?.muddy_ntu);
          if (Number.isFinite(clearNtu) && Number.isFinite(muddyNtu) && clearNtu >= 0 && muddyNtu > clearNtu && muddyNtu <= 3000) {
            const next = { clearNtu, muddyNtu };
            if (mountedRef.current) setSensorSettings(next);
            void AsyncStorage.setItem(SENSOR_SETTINGS_KEY, JSON.stringify(next));
          }
        })
        .catch(() => {});
      setWifiApStatus('connected');
      setWifiApError('');
      startPollingLoop(deviceId);
      return true;
    } catch {
      return false;
    }
  }, [pollWifiApOnce, startPollingLoop]);

  const connectWifiAp = useCallback(() => {
    if (wifiApConnectPromiseRef.current) return wifiApConnectPromiseRef.current;
    const operation = (async () => {
      let deviceId = activeDeviceIdRef.current;
      clearTimers();
      setWifiApStatus('connecting');
      setWifiApError('');
      try {
        const physicalDevice = await connectToAquaSenseWifi();
        if (!deviceId) {
          await refreshSelectedDevice();
          deviceId = physicalDevice.device_id;
        } else if (String(physicalDevice?.device_id || '').toLowerCase() !== String(deviceId).toLowerCase()) {
          throw new Error('The connected Wi-Fi network belongs to a different ESP32.');
        }
        await pollWifiApOnce(deviceId);
        if (!mountedRef.current) return;
        setWifiApStatus('connected');
        setWifiApError('');
        startPollingLoop(deviceId);
      } catch (connectionError) {
        clearTimers();
        await disconnectAquaSenseWifi().catch(() => {});
        if (mountedRef.current) {
          setWifiApStatus('error');
          setWifiApError(connectionError?.message || 'Could not connect to AquaSense-ESP32 Wi-Fi.');
        }
        throw connectionError;
      }
    })();
    const tracked = operation.finally(() => {
      if (wifiApConnectPromiseRef.current === tracked) wifiApConnectPromiseRef.current = null;
    });
    wifiApConnectPromiseRef.current = tracked;
    return tracked;
  }, [clearTimers, pollWifiApOnce, refreshSelectedDevice, startPollingLoop]);

  const disconnectWifiAp = useCallback(async () => {
    clearTimers();
    await disconnectAquaSenseWifi().catch(() => {});
    if (mountedRef.current) {
      setWifiApStatus('disconnected');
      setWifiApSensorValid(false);
      setWifiApError('');
    }
  }, [clearTimers]);

  // Load persisted readings/alerts and start probing ESP32 when activeDeviceId changes.
  useEffect(() => {
    mountedRef.current = true;
    clearTimers();
    previousDeviceOnlineRef.current = null;
    let cancelled = false;

    void Promise.resolve().then(() => {
      if (cancelled) return;
      setDeviceStatusReady(false);
      setWifiApReadings([]);
      setWifiApLastReceivedAt(null);
      setWifiApCycleState(null);
      setWifiApSensorValid(false);
      setWifiApStatus('disconnected');
      setWifiApError('');

      if (!activeDeviceId) {
        setOfflineReadings([]);
        setOfflineAlerts([]);
        // Even without a saved deviceId, periodically probe 192.168.4.1 so manual
        // Wi-Fi connection to AquaSense-ESP32 is picked up automatically.
        wifiRetryTimerRef.current = setInterval(() => {
          void refreshSelectedDevice();
        }, RETRY_INTERVAL_MS);
        return;
      }

      void reloadLocalData();
      void getLastKnownDeviceOnline(activeDeviceId)
        .then((known) => {
          if (!cancelled && activeDeviceIdRef.current === activeDeviceId) {
            previousDeviceOnlineRef.current = known;
            setDeviceStatusReady(true);
          }
        })
        .catch(() => {
          if (!cancelled && activeDeviceIdRef.current === activeDeviceId) {
            setDeviceStatusReady(true);
          }
        });

      void probeAndStartPolling(activeDeviceId).then((connected) => {
        if (cancelled || connected || activeDeviceIdRef.current !== activeDeviceId) return;
        wifiRetryTimerRef.current = setInterval(() => {
          void probeAndStartPolling(activeDeviceId);
        }, RETRY_INTERVAL_MS);
      });
    });

    return () => {
      cancelled = true;
      clearTimers();
    };
  }, [activeDeviceId, clearTimers, probeAndStartPolling, refreshSelectedDevice, reloadLocalData]);

  // Re-probe immediately when returning to the app from Android Wi-Fi Settings.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        if (activeDeviceIdRef.current) {
          if (wifiApStatus !== 'connected') {
            void probeAndStartPolling(activeDeviceIdRef.current);
          }
        } else {
          void refreshSelectedDevice();
        }
      }
    });
    return () => subscription.remove();
  }, [probeAndStartPolling, refreshSelectedDevice, wifiApStatus]);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(SENSOR_SETTINGS_KEY)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw);
        const clearNtu = Number(parsed?.clearNtu);
        const muddyNtu = Number(parsed?.muddyNtu);
        if (Number.isFinite(clearNtu) && Number.isFinite(muddyNtu) && clearNtu >= 0 && muddyNtu > clearNtu && muddyNtu <= 3000) {
          setSensorSettings({ clearNtu, muddyNtu });
        }
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);

  const updateSensorSettings = useCallback(async ({ clearNtu, muddyNtu }) => {
    const clear = Number(clearNtu);
    const muddy = Number(muddyNtu);
    if (!Number.isFinite(clear) || !Number.isFinite(muddy) || clear < 0 || muddy > 3000 || muddy <= clear) {
      throw new Error('Clear NTU must be at least 0, lower than Muddy NTU, and at most 3000.');
    }
    const next = { clearNtu: Number(clear.toFixed(1)), muddyNtu: Number(muddy.toFixed(1)) };
    await updateAquaSenseSensorSettings({ clearNtu: next.clearNtu, muddyNtu: next.muddyNtu });
    await AsyncStorage.setItem(SENSOR_SETTINGS_KEY, JSON.stringify(next));
    if (mountedRef.current) setSensorSettings(next);
    return next;
  }, []);

  useEffect(() => () => {
    mountedRef.current = false;
    clearTimers();
  }, [clearTimers]);

  const clearLocalHistory = useCallback(async () => {
    if (!activeDeviceId) return 0;
    const deletedCount = await clearOfflineReadings(activeDeviceId);
    setWifiApReadings([]);
    await reloadLocalData();
    return deletedCount;
  }, [activeDeviceId, reloadLocalData]);

  const deleteLocalReading = useCallback(async (readingId) => {
    if (!activeDeviceId) return false;
    const deleted = await deleteOfflineReading(activeDeviceId, readingId);
    setWifiApReadings((rows) => rows.filter((row) => String(row.device_reading_id || row.id) !== String(readingId)));
    await reloadLocalData();
    return deleted;
  }, [activeDeviceId, reloadLocalData]);

  const markLocalAlertRead = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    await markOfflineAlertRead(activeDeviceId, alertId);
    await reloadLocalData();
  }, [activeDeviceId, reloadLocalData]);

  const markAllLocalAlertsRead = useCallback(async () => {
    if (!activeDeviceId) return;
    await markAllOfflineAlertsRead(activeDeviceId);
    await reloadLocalData();
  }, [activeDeviceId, reloadLocalData]);

  const handleClearLocalAlert = useCallback(async (alertId) => {
    if (!activeDeviceId) return;
    await clearOfflineAlert(activeDeviceId, alertId);
    await reloadLocalData();
  }, [activeDeviceId, reloadLocalData]);

  const scopedOfflineReadings = filterDeviceRecords(offlineReadings, activeDeviceId);
  const scopedOfflineAlerts = filterDeviceRecords(offlineAlerts, activeDeviceId);
  const scopedWifiApReadings = filterDeviceRecords(wifiApReadings, activeDeviceId);

  const activeReadings = useMemo(
    () => mergeSensorReadings(scopedOfflineReadings, scopedWifiApReadings),
    [scopedOfflineReadings, scopedWifiApReadings],
  );
  const activeLatest = activeReadings[0] || null;

  const activeActivity = useMemo(() => {
    const fresh = Boolean(wifiApLastReceivedAt && nowMs - wifiApLastReceivedAt.getTime() < 10000);
    return { lastSeen: wifiApLastReceivedAt, isOnline: wifiApStatus === 'connected' && fresh };
  }, [nowMs, wifiApLastReceivedAt, wifiApStatus]);

  const deviceOnlineKnown = wifiApStatus === 'connected' && Boolean(wifiApLastReceivedAt);
  const deviceIsOnline = Boolean(activeDeviceId && activeActivity.isOnline);

  useEffect(() => {
    if (!activeDeviceId || !deviceOnlineKnown || !deviceStatusReady) return;
    const previous = previousDeviceOnlineRef.current;
    if (previous !== null && previous !== deviceIsOnline) {
      const eventType = deviceIsOnline ? 'device_online' : 'device_offline';
      void recordAlertEvent(activeDeviceId, eventType, `device-${deviceIsOnline ? 'online' : 'offline'}:${newOperationId()}`)
        .then(() => reloadLocalData())
        .catch((alertError) => console.warn('[Alerts] Could not save device status alert:', alertError));
    }
    previousDeviceOnlineRef.current = deviceIsOnline;
    void saveLastKnownDeviceOnline(activeDeviceId, deviceIsOnline)
      .catch((storageError) => console.warn('[Alerts] Could not save device status:', storageError));
  }, [activeDeviceId, deviceIsOnline, deviceOnlineKnown, deviceStatusReady, reloadLocalData]);

  const value = useMemo(() => ({
    device: activeDevice,
    activeDeviceId,
    loading: deviceLoading,
    error: deviceSelectionError,
    activeReadings,
    activeLatest,
    activeActivity,
    wifiApStatus,
    wifiApError,
    wifiApReadings: scopedWifiApReadings,
    wifiApSensorValid,
    wifiApLastReceivedAt,
    wifiApCycleState: wifiApCycleState?.device_id === activeDeviceId ? wifiApCycleState : null,
    connectWifiAp,
    disconnectWifiAp,
    offlineReadings: scopedOfflineReadings,
    offlineAlerts: scopedOfflineAlerts,
    sensorSettings,
    updateSensorSettings,
    clearLocalHistory,
    deleteLocalReading,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert: handleClearLocalAlert,
  }), [
    activeDevice,
    activeDeviceId,
    deviceLoading,
    deviceSelectionError,
    activeReadings,
    activeLatest,
    activeActivity,
    wifiApStatus,
    wifiApError,
    scopedWifiApReadings,
    wifiApSensorValid,
    wifiApLastReceivedAt,
    wifiApCycleState,
    connectWifiAp,
    disconnectWifiAp,
    scopedOfflineReadings,
    scopedOfflineAlerts,
    sensorSettings,
    updateSensorSettings,
    clearLocalHistory,
    deleteLocalReading,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    handleClearLocalAlert,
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
