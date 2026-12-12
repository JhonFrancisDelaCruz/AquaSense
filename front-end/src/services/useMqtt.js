import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { isSupabaseConfigured, supabase } from './supabase';
import { useDevice } from './deviceContext';
import { matchesDevice, normalizeDeviceId } from './deviceScope';
import { normalizeClarityPercentage, normalizeNtuValue } from './ntuMeasurements';

const MqttContext = createContext(null);
const MAX_LIVE_READINGS = 240;
const MAX_SEEN_IDS = 1000;

function mapReading(row, deviceId) {
  if (!row || !matchesDevice(row, deviceId) || row.data_source !== 'physical_sensor') return null;
  const ntuValue = normalizeNtuValue(row.ntu_value);
  const clarityPercentage = normalizeClarityPercentage(row.clarity_percentage);
  const adcValue = row.turbidity_value ?? row.raw_adc ?? row.adc;
  const validAdc = adcValue !== null && adcValue !== undefined && adcValue !== ''
    && Number.isInteger(Number(adcValue)) && Number(adcValue) >= 0 && Number(adcValue) <= 4095;
  // Keep physical ADC readings even when firmware NTU and stored clarity are absent.
  if (ntuValue === null && clarityPercentage === null && !validAdc) return null;
  const timestamp = Date.parse(row.created_at);
  if (!Number.isFinite(timestamp)) return null;

  const readingId = String(row.device_reading_id || row.reading_id || row.id || '');
  if (!readingId) return null;
  return {
    ...row,
    id: `realtime:${readingId}`,
    device_reading_id: readingId,
    device_id: normalizeDeviceId(deviceId),
    ntu_value: ntuValue,
    clarity_percentage: clarityPercentage,
    mode: row.mode === 'analog' || row.mode === 'digital' ? row.mode : null,
    ntu: row.mode === 'digital' ? null : row.ntu ?? null,
    voltage: row.mode === 'digital' ? null : row.voltage ?? null,
    digital_state: row.mode === 'digital' ? row.digital_state ?? null : null,
    created_at: new Date(timestamp).toISOString(),
  };
}

export function MqttProvider({ children }) {
  const { activeDeviceId } = useDevice();
  const [readings, setReadings] = useState([]);
  const [status, setStatus] = useState(isSupabaseConfigured ? 'unselected' : 'unconfigured');
  const [subscriptionDeviceId, setSubscriptionDeviceId] = useState('');
  const [error, setError] = useState('');
  const [now, setNow] = useState(0);
  const seenIds = useRef(new Set());
  const activeDeviceIdRef = useRef(activeDeviceId);

  useEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
  }, [activeDeviceId]);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    const seenIdsForEffect = seenIds.current;
    Promise.resolve().then(() => {
      if (!active) return;
      setReadings([]);
      seenIdsForEffect.clear();
      setError('');
    });
    if (!isSupabaseConfigured || !supabase) {
      Promise.resolve().then(() => {
        setSubscriptionDeviceId('');
        setStatus('unconfigured');
        setError('Supabase Realtime is not configured.');
      });
      return undefined;
    }
    if (!activeDeviceId) {
      Promise.resolve().then(() => {
        setSubscriptionDeviceId('');
        setStatus('unselected');
      });
      return undefined;
    }

    Promise.resolve().then(() => {
      if (!active) return;
      setSubscriptionDeviceId(activeDeviceId);
      setStatus('connecting');
    });
    const channel = supabase.channel(`device-readings-${activeDeviceId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'sensor_readings',
        filter: `device_id=eq.${activeDeviceId}`,
      }, ({ new: row }) => {
        if (!active || activeDeviceIdRef.current !== activeDeviceId) return;
        const incoming = mapReading(row, activeDeviceId);
        if (!incoming || seenIds.current.has(incoming.device_reading_id)) return;
        seenIds.current.add(incoming.device_reading_id);
        if (seenIds.current.size > MAX_SEEN_IDS) {
          seenIds.current.delete(seenIds.current.values().next().value);
        }
        setNow(Date.now());
        setReadings((current) => [...current, incoming]
          .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at))
          .slice(-MAX_LIVE_READINGS));
      })
      .subscribe((nextStatus) => {
        if (!active || activeDeviceIdRef.current !== activeDeviceId) return;
        if (nextStatus === 'SUBSCRIBED') {
          setError('');
          setStatus('connected');
        } else if (nextStatus === 'CHANNEL_ERROR' || nextStatus === 'TIMED_OUT') {
          setError('Supabase Realtime could not connect for the selected device.');
          setStatus('error');
        } else if (nextStatus === 'CLOSED') {
          setStatus('disconnected');
        } else {
          setStatus('reconnecting');
        }
      });

    return () => {
      active = false;
      setReadings([]);
      seenIdsForEffect.clear();
      void supabase.removeChannel(channel);
    };
  }, [activeDeviceId]);

  const scopedReadings = useMemo(
    () => subscriptionDeviceId === activeDeviceId
      ? readings.filter((reading) => matchesDevice(reading, activeDeviceId))
      : [],
    [activeDeviceId, readings, subscriptionDeviceId],
  );
  const scopedStatus = !isSupabaseConfigured
    ? 'unconfigured'
    : subscriptionDeviceId === activeDeviceId
      ? status
      : activeDeviceId ? 'connecting' : 'unselected';
  const scopedError = !isSupabaseConfigured || subscriptionDeviceId === activeDeviceId ? error : '';
  const clear = useCallback(() => setReadings([]), []);
  const value = useMemo(() => ({
    readings: scopedReadings,
    latest: scopedReadings[scopedReadings.length - 1] || null,
    status: scopedStatus,
    error: scopedError,
    clear,
    now,
  }), [scopedReadings, scopedStatus, scopedError, clear, now]);
  return <MqttContext.Provider value={value}>{children}</MqttContext.Provider>;
}

export function useMqtt() {
  const value = useContext(MqttContext);
  if (!value) throw new Error('useMqtt must be used inside MqttProvider.');
  return value;
}
