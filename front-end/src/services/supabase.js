
import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { filterDeviceRecords, requireDeviceId } from './deviceScope';

const url = process.env.EXPO_PUBLIC_SUPABASE_URL;
const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(url && anonKey);
export const isBackendConfigured = isSupabaseConfigured;
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;
const LEGACY_READING_COLUMNS =
  'id, device_reading_id, device_id, turbidity_value, water_status, created_at, data_source';
const CURRENT_READING_COLUMNS =
  'id, device_reading_id, device_id, turbidity_value, sensor_voltage, ntu_value, ntu_calibrated, clarity_percentage, water_status, created_at, data_source';
let warnedMissingNtuSchema = false;

const webSessionStorage = {
  getItem: async (key) => globalThis.sessionStorage?.getItem(key) ?? null,
  setItem: async (key, value) => {
    if (!globalThis.sessionStorage) throw new Error('Browser session storage is unavailable.');
    globalThis.sessionStorage.setItem(key, value);
  },
  removeItem: async (key) => globalThis.sessionStorage?.removeItem(key),
};

const authStorage = Platform.OS === 'web'
  ? webSessionStorage
  : {
      getItem: (key) => SecureStore.getItemAsync(key),
      setItem: (key, value) => SecureStore.setItemAsync(key, value),
      removeItem: (key) => SecureStore.deleteItemAsync(key),
    };

export const supabase = isSupabaseConfigured
  ? createClient(url, anonKey, {
      auth: {
        storage: authStorage,
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: false,
        flowType: 'pkce',
      },
    })
  : null;

function markReadingsUnconverted(readings) {
  return (readings || []).map((reading) => ({
    ...reading,
    ntu_value: null,
  }));
}

function warnMissingNtuSchema() {
  if (warnedMissingNtuSchema) return;
  warnedMissingNtuSchema = true;
  console.warn(
    '[Data] NTU storage migration is not applied; readings are shown without NTU or clarity. Apply the pending Supabase migration.',
  );
}

async function querySensorReadings(buildQuery, preferCurrentSchema = true) {
  if (!preferCurrentSchema) {
    const result = await buildQuery(false);
    return {
      ...result,
      data: result.error ? result.data : markReadingsUnconverted(result.data),
      usedLegacySchema: true,
    };
  }

  const result = await buildQuery(true);
  if (!result.error || result.error.code !== '42703') {
    return { ...result, usedLegacySchema: false };
  }

  const legacyResult = await buildQuery(false);
  if (legacyResult.error) return { ...legacyResult, usedLegacySchema: true };
  warnMissingNtuSchema();
  return {
    ...legacyResult,
    data: markReadingsUnconverted(legacyResult.data),
    usedLegacySchema: true,
  };
}


export async function getDeviceSnapshot(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');

  const [deviceResponse, readingResult] = await Promise.all([
    supabase.functions.invoke('list-assigned-devices', {
      body: { query: scopedDeviceId },
    }),
    querySensorReadings((includeCurrentColumns) => supabase.from('sensor_readings')
      .select(includeCurrentColumns ? CURRENT_READING_COLUMNS : LEGACY_READING_COLUMNS)
      .eq('device_id', scopedDeviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(100)),
  ]);

  if (deviceResponse.error) throw deviceResponse.error;
  if (readingResult.error) throw readingResult.error;

  const device = (deviceResponse.data?.devices || []).find(
    item => String(item.id).toLowerCase() === scopedDeviceId
  );

  if (!device) {
    throw new Error('The selected device is unavailable or no longer authorized.');
  }

  if (device.last_seen) {
    device.is_online = Date.now() - Date.parse(device.last_seen) < 180000;
  }

  return {
    device,
    readings: filterDeviceRecords(readingResult.data || [], scopedDeviceId),
  };
}


export async function getReadings({ deviceId, from, to, maxRows = 5000 } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');

  const pageSize = 1000;
  const readings = [];
  let preferCurrentSchema = true;

  for (let offset = 0; ; offset += pageSize) {
    const { data, error, usedLegacySchema } = await querySensorReadings((includeCurrentColumns) => {
      let query = supabase.from('sensor_readings')
        .select(includeCurrentColumns
          ? 'id, device_id, turbidity_value, sensor_voltage, ntu_value, ntu_calibrated, clarity_percentage, water_status, created_at, data_source'
          : LEGACY_READING_COLUMNS)
        .eq('device_id', scopedDeviceId)
        .eq('data_source', 'physical_sensor')
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, Math.min(offset + pageSize, maxRows) - 1);

      if (from) query = query.gte('created_at', from);
      if (to) query = query.lte('created_at', to);
      return query;
    }, preferCurrentSchema);
    if (error) throw error;

    preferCurrentSchema = !usedLegacySchema;
    readings.push(...(data || []));
    if (!data || data.length < pageSize || readings.length >= maxRows) return readings;
  }
}

export async function getReadingsPage({ deviceId, from, to, page = 0, pageSize = 20 } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');
  if (!Number.isInteger(page) || page < 0) throw new Error('Reading page must be a non-negative integer.');
  if (!Number.isInteger(pageSize) || pageSize < 1) throw new Error('Reading page size must be a positive integer.');

  const start = page * pageSize;
  const { data, count, error } = await querySensorReadings((includeCurrentColumns) => {
    let query = supabase.from('sensor_readings')
      .select(includeCurrentColumns
        ? 'id, device_id, turbidity_value, sensor_voltage, ntu_value, ntu_calibrated, clarity_percentage, water_status, created_at, data_source'
        : LEGACY_READING_COLUMNS, { count: 'exact' })
      .eq('device_id', scopedDeviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(start, start + pageSize - 1);

    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);
    return query;
  });
  if (error) throw error;

  return { readings: data || [], totalCount: count || 0 };
}

export async function clearDeviceReadingHistory(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase.functions.invoke('clear-device-history', {
    body: { deviceId: scopedDeviceId },
  });
  if (error) {
    let serverMessage = '';
    if (error.context && typeof error.context.clone === 'function') {
      try {
        const responseBody = await error.context.clone().json();
        serverMessage = responseBody?.error || '';
      } catch {
        serverMessage = '';
      }
    }
    throw new Error(serverMessage || error.message || 'Could not clear sensor history.');
  }
  if (!data || data.success !== true
      || !Number.isSafeInteger(data.deletedCount)
      || data.deletedCount < 0) {
    throw new Error('The server did not confirm clearing sensor history.');
  }
  return { deletedCount: data.deletedCount };
}

export async function getRepresentativeReadings({ deviceId, from, to, maxPoints = 30 } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');
  if (!Number.isInteger(maxPoints) || maxPoints < 3) throw new Error('Graph point limit must be at least three.');

  const columns = 'id, device_reading_id, turbidity_value, water_status, created_at';
  const buildQuery = (ascending, includeCount = false) => {
    let query = includeCount
      ? supabase.from('sensor_readings').select(columns, { count: 'exact' })
      : supabase.from('sensor_readings').select(columns);
    query = query
      .eq('device_id', scopedDeviceId)
      .eq('data_source', 'physical_sensor')
      .not('turbidity_value', 'is', null)
      .gte('turbidity_value', 0)
      .lte('turbidity_value', 4095)
      .order('created_at', { ascending })
      .order('id', { ascending });
    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);
    return query;
  };

  const pageSize = 1000;
  const { data: firstPage, count, error: firstError } = await buildQuery(true, true).range(0, pageSize - 1);
  if (firstError?.code === '42703') {
    warnMissingNtuSchema();
    return [];
  }
  if (firstError) throw firstError;
  if (!firstPage?.length || !count) return [];
  if (count <= maxPoints) return firstPage;

  const { data: latestRows, error: latestError } = await buildQuery(false).range(0, 0);
  if (latestError) throw latestError;
  const first = firstPage[0];
  const latest = latestRows?.[0];
  if (!latest) return [first];

  const startTime = Date.parse(first.created_at);
  const endTime = Date.parse(latest.created_at);
  const bucketCount = Math.floor((maxPoints - 2) / 2);
  const buckets = Array.from({ length: bucketCount }, () => ({ minimum: null, maximum: null }));
  const selected = new Map([
    [String(first.id), first],
    [String(latest.id), latest],
  ]);

  const consider = (reading, index) => {
    const time = Date.parse(reading.created_at);
    const value = Number(reading.turbidity_value);
    if (!Number.isFinite(time) || !Number.isFinite(value) || value < 0 || value > 4095) return;
    if (String(reading.id) === String(first.id) || String(reading.id) === String(latest.id)) return;

    const bucketIndex = endTime > startTime
      ? Math.min(bucketCount - 1, Math.floor(((time - startTime) / (endTime - startTime)) * bucketCount))
      : Math.min(bucketCount - 1, Math.floor((index / count) * bucketCount));
    const bucket = buckets[bucketIndex];

    if (!bucket.minimum
      || value < Number(bucket.minimum.turbidity_value)
      || (value === Number(bucket.minimum.ntu_value) && time < Date.parse(bucket.minimum.created_at))) {
      bucket.minimum = reading;
    }

    if (!bucket.maximum
      || value > Number(bucket.maximum.turbidity_value)
      || (value === Number(bucket.maximum.ntu_value) && time > Date.parse(bucket.maximum.created_at))) {
      bucket.maximum = reading;
    }
  };

  firstPage.forEach(consider);

  for (let offset = pageSize; ; offset += pageSize) {
    const { data, error } = await buildQuery(true).range(offset, offset + pageSize - 1);
    if (error) throw error;
    (data || []).forEach((reading, index) => consider(reading, offset + index));
    if (!data || data.length < pageSize) break;
  }

  buckets.forEach(({ minimum, maximum }) => {
    if (minimum) selected.set(String(minimum.id), minimum);
    if (maximum) selected.set(String(maximum.id), maximum);
  });

  return [...selected.values()]
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || String(a.id).localeCompare(String(b.id)))
    .slice(0, maxPoints);
}

export async function getReadingAverages({ deviceId, from, to, interval = 'day' } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');
  if (interval !== 'hour' && interval !== 'day') throw new Error('Reading average interval must be hour or day.');

  const pageSize = 1000;
  const buckets = new Map();

  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from('sensor_readings')
      .select('ntu_value, water_status, created_at')
      .eq('device_id', scopedDeviceId)
      .eq('data_source', 'physical_sensor')
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (from) query = query.gte('created_at', from);
    if (to) query = query.lte('created_at', to);

    const { data, error } = await query;
    if (error?.code === '42703') {
      warnMissingNtuSchema();
      return [];
    }
    if (error) throw error;

    for (const reading of data || []) {
      const timestamp = Date.parse(reading.created_at);
      const value = Number(reading.ntu_value);
      if (reading.ntu_value === null || reading.ntu_value === undefined
          || !Number.isFinite(timestamp) || !Number.isFinite(value) || value < 0 || value > 3000) continue;

      const manilaDate = new Date(timestamp + MANILA_OFFSET_MS);
      if (interval === 'hour') manilaDate.setUTCMinutes(0, 0, 0);
      else manilaDate.setUTCHours(0, 0, 0, 0);

      const bucketTime = manilaDate.getTime() - MANILA_OFFSET_MS;
      const bucket = buckets.get(bucketTime) || { sum: 0, count: 0, sampleTimestamp: null, waterStatus: null };
      bucket.sum += value;
      bucket.count += 1;
      bucket.sampleTimestamp = reading.created_at;
      bucket.waterStatus = reading.water_status;
      buckets.set(bucketTime, bucket);
    }

    if (!data || data.length < pageSize) break;
  }

  return [...buckets.entries()]
    .sort(([timeA], [timeB]) => timeA - timeB)
    .map(([time, bucket]) => ({
      timestamp: new Date(time).toISOString(),
      value: bucket.sum / bucket.count,
      count: bucket.count,
      sampleTimestamp: bucket.sampleTimestamp,
      water_status: bucket.waterStatus,
      aggregation: interval,
    }));
}

export async function getAlerts(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');

  const { data, error } = await supabase.from('alerts')
    .select('id, device_id, device_reading_id, message, severity, is_read, created_at, event_type, event_key, data_source')
    .eq('device_id', scopedDeviceId)
    .in('data_source', ['physical_sensor', 'app_event'])
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) throw error;
  return filterDeviceRecords(data || [], scopedDeviceId);
}

export async function getUnreadAlertCount(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured.');
  const { count, error } = await supabase.from('alerts')
    .select('id', { count: 'exact', head: true })
    .eq('device_id', scopedDeviceId)
    .eq('is_read', false);
  if (error) throw error;
  return count || 0;
}

export async function createAlertEvent({ deviceId, eventType, eventKey, message, severity, createdAt }) {
  const result = await syncOfflineBatch({
    deviceId,
    alerts: [{
      device_id: requireDeviceId(deviceId),
      event_type: eventType,
      event_key: eventKey,
      message,
      severity,
      created_at: createdAt,
    }],
  });
  if (!result.alerts[0]?.synced) throw new Error('The server did not confirm the alert event.');
}

async function invokeOwnerOperation(deviceId, body) {
  const scopedDeviceId = requireDeviceId(deviceId);
  if (!supabase) throw new Error('Supabase is not configured for owner operations.');
  const { data, error } = await supabase.functions.invoke('sync-offline-data', {
    body: { ...body, device_id: scopedDeviceId },
  });
  if (error) {
    let serverMessage = '';
    if (error.context && typeof error.context.clone === 'function') {
      try {
        const responseBody = await error.context.clone().json();
        serverMessage = responseBody?.error || '';
      } catch {
        serverMessage = '';
      }
    }
    throw new Error(serverMessage || error.message || 'Owner operation failed.');
  }
  if (!data || data.success !== true) throw new Error('The server did not confirm the owner operation.');
  return data;
}

export async function manageCloudAlert(deviceId, action, alertId = null) {
  await invokeOwnerOperation(deviceId, {
    operation: 'manage_alert',
    action,
    alert_id: alertId,
  });
}

export async function syncOfflineBatch({ deviceId, readings = [], cycles = [], alerts = [] } = {}) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const allRecords = [...readings, ...cycles, ...alerts];
  if (allRecords.some((record) => String(record?.device_id || '').toLowerCase() !== scopedDeviceId)) {
    throw new Error('The offline queue contains a record for another device.');
  }
  const data = await invokeOwnerOperation(scopedDeviceId, {
    operation: 'sync',
    readings,
    cycles,
    alerts,
  });
  const results = data.results;
  if (!results
      || !Array.isArray(results.readings)
      || !Array.isArray(results.cycles)
      || !Array.isArray(results.alerts)
      || results.readings.length !== readings.length
      || results.cycles.length !== cycles.length
      || results.alerts.length !== alerts.length) {
    throw new Error('The sync response did not contain one result per submitted record.');
  }
  return results;
}

export function formatReading(value) {
  const ntu = Number(value);
  return Number.isFinite(ntu) && ntu >= 0 && ntu <= 3000
    ? `${ntu.toLocaleString(undefined, { maximumFractionDigits: 1 })} NTU`
    : '-- NTU';
}

export function getDeviceActivity(device, latestReading, nowMs = Date.now()) {
  const deviceSeenMs = device?.last_seen ? Date.parse(device.last_seen) : NaN;
  const readingSeenMs = latestReading?.created_at ? Date.parse(latestReading.created_at) : NaN;
  const lastSeenMs = Number.isFinite(deviceSeenMs) && Number.isFinite(readingSeenMs)
    ? Math.max(deviceSeenMs, readingSeenMs)
    : Number.isFinite(deviceSeenMs)
      ? deviceSeenMs
      : readingSeenMs;
  const valid = Number.isFinite(lastSeenMs);
  const deviceOnline = Boolean(device?.is_online) || (Number.isFinite(deviceSeenMs) && nowMs - deviceSeenMs < 180000);
  const readingFresh = Number.isFinite(readingSeenMs) && nowMs - readingSeenMs >= -300000 && nowMs - readingSeenMs < 120000;

  return {
    lastSeen: valid ? new Date(lastSeenMs) : null,
    isOnline: deviceOnline || readingFresh,
  };
}


export async function checkInternetReachable(timeoutMs = 4000) {
  if (!url || !anonKey) return false;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(`${url}/auth/v1/health`, {
      method: 'GET',
      headers: { apikey: anonKey },
      signal: controller.signal,
    });
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
