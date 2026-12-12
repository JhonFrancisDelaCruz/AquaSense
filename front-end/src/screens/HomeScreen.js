import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, StyleSheet } from 'react-native';
import Icon from '../components/Icon';
import Button from '../components/Button';
import Header from '../components/Header';
import Badge from '../components/Badge';
import ConnectionBanner from '../components/ConnectionBanner';
import NoDeviceState from '../components/NoDeviceState';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import TurbidityChart from '../components/TurbidityChart';
import { getColors, shadow, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useMqtt } from '../services/useMqtt';
import { isBackendConfigured } from '../services/supabase';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import {
  isSensorReadingStale,
  isValidSensorReading,
  mergeSensorReadings,
  selectLatestSensorReading,
} from '../services/sensorReadings';

function SummaryCard({ icon, label, value, badge, tone }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  return (
    <View style={[styles.summaryCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
      <Icon name={icon} size={18} color={palette.neutralText} />
      <Text style={[styles.summaryLabel, { color: palette.text }]}>{label}</Text>
      <Text style={[styles.summaryValue, { color: palette.value }]}>{value}</Text>
      <Badge text={badge} tone={tone} style={styles.smallBadge} />
    </View>
  );
}

export default function HomeScreen({ onRegisterDevice, onOpenCalibration }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const {
    device,
    activeReadings: storedReadings,
    activeActivity: activity,
    connectionMode,
    offlineModeEnabled,
    wifiApSensorValid,
    wifiApError,
    loading,
    error,
    activeDeviceId,
    refresh,
  } = useAquasense();
  const { readings: mqttReadings, status: mqttStatus } = useMqtt();
  const [nowMs, setNowMs] = useState(0);
  const [retrying, setRetrying] = useState(false);
  const isDirectWifiMode = connectionMode === 'wifi_ap_offline';
  const useCachedData = offlineModeEnabled || (connectionMode !== 'wifi_online' && mqttStatus !== 'connected');

  useEffect(() => {
    const updateTime = () => setNowMs(Date.now());
    const initial = setTimeout(updateTime, 0);
    const timer = setInterval(updateTime, 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  const readings = useMemo(() => {
    if (!activeDeviceId) return [];
    if (isDirectWifiMode || offlineModeEnabled) return storedReadings;
    return mergeSensorReadings(storedReadings, mqttReadings);
  }, [activeDeviceId, isDirectWifiMode, offlineModeEnabled, storedReadings, mqttReadings]);
  const latest = activeDeviceId && nowMs > 0
    ? selectLatestSensorReading(readings, nowMs)
    : null;

  const latestNtu = normalizeCalibratedNtuValue(latest);
  const chartUnit = 'NTU';
  const chartMaxValue = 3000;
  const chartData = (() => {
    if (!nowMs || !readings.length) return [];
    return readings
      .filter((reading) => {
        const timestamp = Date.parse(reading.created_at);
        return Number.isFinite(timestamp) && isValidSensorReading(reading, nowMs)
          && timestamp <= nowMs + 60000 && normalizeCalibratedNtuValue(reading) !== null;
      })
      .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
      .map((reading) => ({
        id: reading.device_reading_id || reading.id,
        device_reading_id: reading.device_reading_id,
        timestamp: reading.created_at,
        value: normalizeCalibratedNtuValue(reading),
        water_status: reading.water_status,
      }));
  })();
  const deviceBadgeText = isDirectWifiMode
    ? (wifiApSensorValid ? 'Wi-Fi Connected' : wifiApError || 'Sensor unavailable')
    : activity.isOnline
      ? 'Connected'
      : latest
        ? 'Device Offline'
        : 'Waiting for data';
  const graphReadingAge = latest && isSensorReadingStale(latest, nowMs)
    ? `Stale ${isDirectWifiMode ? 'direct Wi-Fi' : useCachedData ? 'cached' : 'live'}`
    : isDirectWifiMode ? 'Direct Wi-Fi' : useCachedData ? 'Cached' : 'Live';
  const retryReading = async () => {
    if (retrying) return;
    setRetrying(true);
    try {
      await refresh();
    } finally {
      setRetrying(false);
    }
  };

  if (!activeDeviceId) {
    return (
      <ScrollView
        style={[styles.screen, { backgroundColor: palette.background }]}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <Header subtitle="Water Filtration Monitoring" />
        <NoDeviceState onRegisterDevice={onRegisterDevice} />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={[styles.screen, { backgroundColor: palette.background }]} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <Header subtitle="Water Filtration Monitoring" />
      <ConnectionBanner />
      <SensorMeasurementCards reading={latest} onOpenCalibration={onOpenCalibration} />
      <View style={styles.readingMeta}>
        <Text style={[styles.timestamp, { color: palette.mutedText }]}>
          {latest
            ? `Last updated · ${isDirectWifiMode ? 'Direct Wi-Fi' : useCachedData ? 'Cached' : 'Live'}: ${new Date(latest.created_at).toLocaleString()}`
            : isDirectWifiMode
              ? 'Waiting for ESP32 Wi-Fi sensor readings...'
              : loading
                ? 'Loading sensor readings...'
                : error
                  ? 'Could not load sensor readings.'
                  : 'No sensor reading received yet'}
        </Text>
      </View>
      <View style={styles.row}>
        <SummaryCard
          icon="trend"
          label="Device"
          value={device?.device_name || 'Aquasense'}
          badge={deviceBadgeText}
          tone={isDirectWifiMode ? (wifiApSensorValid ? 'green' : 'yellow') : activity.isOnline ? 'green' : latest ? 'red' : 'info'}
        />
        <SummaryCard icon="clock" label="Last Reading" value={latest ? new Date(latest.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : loading ? 'Loading' : '--'} badge={latest ? new Date(latest.created_at).toLocaleDateString() : 'No reading'} tone={latest ? 'info' : 'red'} />
      </View>
      <View style={[styles.chartCard, !dark && shadow, { backgroundColor: palette.card, borderColor: palette.border, borderWidth: 1 }]}>
        <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Turbidity Trend ({chartUnit})</Text>
        <Text style={[styles.chartSub, { color: palette.mutedText }]}>
          {isDirectWifiMode
            ? `${graphReadingAge} sensor readings · ${chartData.length} points`
            : error || (!isBackendConfigured
              ? 'Configure Supabase to connect to sensor data'
              : !activeDeviceId
                ? 'Select an authorized device to view sensor data'
              : `${graphReadingAge} sensor readings · ${chartData.length} points`)}
        </Text>
        {error && !isDirectWifiMode ? (
          <Button
            title="Retry sensor data"
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.actionButton}
            loading={retrying}
            disabled={retrying || loading}
            onPress={() => { void retryReading(); }}
          />
        ) : null}
        <View style={{ marginTop: 10 }}>
          {chartData.length ? (
            <TurbidityChart
              key={activeDeviceId}
              data={chartData}
              unit={chartUnit}
              maxValue={chartMaxValue}
              lineColor="#16A34A"
            />
          ) : (
            <Text style={[styles.chartSub, { color: palette.mutedText }]}>
              {isDirectWifiMode
                ? 'Waiting for sensor readings from ESP32...'
                : loading
                  ? 'Loading recent readings...'
                  : error
                    ? 'Could not load recent readings.'
                    : !isBackendConfigured
                      ? 'Configure Supabase to view live readings.'
                      : 'Waiting for valid NTU readings.'}
            </Text>
          )}
        </View>
      </View>
      <Text style={[styles.chartSub, { color: palette.mutedText, textAlign: 'center', marginHorizontal: 18, marginTop: 10 }]}>
        
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 96 },
  readingMeta: { marginHorizontal: 12, marginTop: 2 },
  timestamp: { fontSize: 11, marginTop: 2, lineHeight: 16, fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', gap: 12, marginHorizontal: 12, marginTop: 12 },
  summaryCard: { flex: 1, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 12, borderWidth: 1 },
  summaryLabel: { marginTop: 8, fontSize: 10 },
  summaryValue: { fontSize: 15, fontWeight: '700', marginTop: 1 },
  smallBadge: { alignSelf: 'flex-start', marginTop: 4 },
  chartCard: { marginHorizontal: 12, marginTop: 12, borderRadius: 14, padding: 14, borderWidth: 1 },
  chartTitle: { fontSize: 12, fontWeight: '600' },
  chartSub: { fontSize: 10, marginTop: 2, lineHeight: 15 },
});
