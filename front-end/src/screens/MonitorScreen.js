import React, { useEffect, useMemo, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import Badge from '../components/Badge';
import FiltrationCycleSection from '../components/FiltrationCycleSection';
import SensorMeasurementCards from '../components/SensorMeasurementCards';
import TurbidityChart from '../components/TurbidityChart';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { selectLatestSensorReading } from '../services/sensorReadings';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';

export default function MonitorScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    activeReadings,
    activeDeviceId,
    wifiApStatus,
    loading,
  } = useAquasense();
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    const initial = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 2000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, []);

  const latest = activeDeviceId ? selectLatestSensorReading(activeReadings, nowMs) : null;
  const chartData = useMemo(() => activeReadings
    .map((reading) => {
      const ntu = normalizeCalibratedNtuValue(reading);
      const timestamp = reading?.created_at;
      if (ntu === null || !Number.isFinite(Date.parse(timestamp || ''))) return null;
      return { id: reading.device_reading_id || reading.id, timestamp, value: ntu };
    })
    .filter(Boolean)
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp)),
  [activeReadings]);

  const clarityChartData = useMemo(() => activeReadings
    .map((reading) => {
      const clarity = normalizeClarityPercentage(reading?.clarity_percentage);
      const timestamp = reading?.created_at;
      if (clarity === null || !Number.isFinite(Date.parse(timestamp || ''))) return null;
      return { id: reading.device_reading_id || reading.id, timestamp, value: clarity };
    })
    .filter(Boolean)
    .sort((left, right) => Date.parse(left.timestamp) - Date.parse(right.timestamp)),
  [activeReadings]);

  const connected = wifiApStatus === 'connected';

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 20 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View>
          <Text style={[styles.brandKicker, { color: palette.primary }]}>AQUASENSE</Text>
          <Text style={[styles.title, { color: palette.textStrong }]}>Monitoring</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>Live ESP32 sensor readings</Text>
        </View>
        <Badge text={connected ? 'Connected' : loading || wifiApStatus === 'connecting' ? 'Connecting' : 'Disconnected'} tone={connected ? 'green' : 'yellow'} />
      </View>

      <SensorMeasurementCards reading={latest} />

      <View style={[styles.chartCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.chartHeading}>
          <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Live Sensor Trend</Text>
          <Text style={[styles.chartSubtitle, { color: palette.mutedText }]}>Turbidity · NTU</Text>
        </View>
        {chartData.length ? (
          <TurbidityChart
            data={chartData}
            unit="NTU"
            minValue={0}
            maxValue={3000}
            maxGapMs={300000}
          />
        ) : (
          <Text style={[styles.chartEmpty, { color: palette.mutedText }]}>
            Waiting for NTU readings from the ESP32.
          </Text>
        )}
      </View>

      <View style={[styles.chartCard, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.chartHeading}>
          <Text style={[styles.chartTitle, { color: palette.textStrong }]}>Water Clarity Trend</Text>
          <Text style={[styles.chartSubtitle, { color: palette.mutedText }]}>ESP32-reported clarity · %</Text>
        </View>
        {clarityChartData.length ? (
          <TurbidityChart data={clarityChartData} unit="%" minValue={0} maxValue={100} maxGapMs={300000} />
        ) : (
          <Text style={[styles.chartEmpty, { color: palette.mutedText }]}>
            Clarity percentage is unavailable until the ESP32 provides a valid value.
          </Text>
        )}
      </View>

      <View style={{ marginHorizontal: 12, marginTop: 12 }}>
        <FiltrationCycleSection />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 100 },
  header: { marginHorizontal: 14, marginBottom: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandKicker: { fontSize: 9, lineHeight: 13, fontWeight: '800', letterSpacing: 1.5, marginBottom: 3 },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.35 },
  subtitle: { fontSize: 11, marginTop: 3 },
  chartCard: { marginHorizontal: 12, marginTop: 12, padding: 14, borderWidth: 1, borderRadius: 12 },
  chartHeading: { marginBottom: 10 },
  chartTitle: { fontSize: 14, fontWeight: '700' },
  chartSubtitle: { fontSize: 10, marginTop: 3 },
  chartEmpty: { fontSize: 11, lineHeight: 17, paddingVertical: 28, textAlign: 'center' },
});
