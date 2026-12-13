import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';

export default function SensorCalibrationSection() {
  const { activeLatest, wifiApStatus, wifiApSensorValid } = useAquasense();
  const { dark } = useTheme();
  const palette = getColors(dark);

  const ntu = normalizeCalibratedNtuValue(activeLatest);
  const clarity = normalizeClarityPercentage(activeLatest?.clarity_percentage);
  const rawAdc = Number(activeLatest?.raw_adc);
  const hasRawAdc = Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095;
  const connected = wifiApStatus === 'connected';
  const sensorReady = connected && wifiApSensorValid && ntu !== null;

  const Metric = ({ label, value, unit }) => (
    <View style={[styles.metric, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
      <Text style={[styles.metricLabel, { color: palette.mutedText }]}>{label}</Text>
      <Text style={[styles.metricValue, { color: palette.textStrong }]}>{value}</Text>
      {unit ? <Text style={[styles.unit, { color: palette.mutedText }]}>{unit}</Text> : null}
    </View>
  );

  return (
    <Card title="Live Sensor Readings" icon="activity" style={styles.card}>
      <View style={styles.statusRow}>
        <View style={[styles.statusDot, { backgroundColor: sensorReady ? palette.success : palette.mutedText }]} />
        <Text style={[styles.statusText, { color: palette.mutedText }]}>
          {sensorReady ? 'Receiving valid physical sensor data' : connected ? 'Waiting for a valid sensor reading' : 'Connect to AquaSense-ESP32 to view live readings'}
        </Text>
      </View>
      <View style={styles.metrics}>
        <Metric label="TURBIDITY" value={ntu === null ? '—' : ntu.toFixed(1)} unit="NTU" />
        <Metric label="RAW SENSOR" value={hasRawAdc ? String(rawAdc) : '—'} unit="ADC" />
        <Metric label="WATER CLARITY" value={clarity === null ? '—' : clarity.toFixed(1)} unit="%" />
      </View>
      {!hasRawAdc ? (
        <Text style={[styles.note, { color: palette.mutedText }]}>
          Raw ADC is not currently included in the ESP32 response. NTU and clarity are displayed directly from the firmware.
        </Text>
      ) : null}
      <View style={[styles.info, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <Text style={[styles.infoTitle, { color: palette.textStrong }]}>About sensor accuracy</Text>
        <Text style={[styles.note, { color: palette.mutedText }]}>
          A sensitivity control cannot safely correct the actual NTU measurement by itself. Accurate calibration requires readings from known clear and cloudy reference samples and matching calibration logic in the ESP32 firmware. This app currently displays the measurements reported by the sensor firmware without changing them.
        </Text>
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 4 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 12 },
  statusDot: { width: 8, height: 8, borderRadius: 4 },
  statusText: { flex: 1, fontSize: 11, lineHeight: 16 },
  metrics: { flexDirection: 'row', gap: 8 },
  metric: { flex: 1, minWidth: 0, padding: 10, borderRadius: 12, borderWidth: 1 },
  metricLabel: { fontSize: 8, fontWeight: '800', letterSpacing: 0.5 },
  metricValue: { fontSize: 17, fontWeight: '800', marginTop: 7, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 9, marginTop: 2 },
  info: { padding: 12, borderRadius: 12, borderWidth: 1, marginTop: 13 },
  infoTitle: { fontSize: 12, fontWeight: '800', marginBottom: 3 },
  note: { fontSize: 10, lineHeight: 15, marginTop: 7 },
});
