import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';

export default function SensorCalibrationSection() {
  const { activeLatest, wifiApStatus, wifiApSensorValid } = useAquasense();
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(activeLatest);
  const connected = wifiApStatus === 'connected' && wifiApSensorValid;

  return (
    <Card title="NTU Measurement" icon="sliders-horizontal" style={styles.card}>
      <Text style={[styles.body, { color: palette.mutedText }]}>
        AquaSense converts the SEN0189 analog signal into an NTU reading on the ESP32. The app receives and uses NTU only. Raw ADC counts and sensor voltage are not used for app measurements, graphs, or filtration progress.
      </Text>
      <View style={[styles.current, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <Text style={[styles.label, { color: palette.mutedText }]}>CURRENT TURBIDITY</Text>
        <Text style={[styles.value, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
          {ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`}
        </Text>
        <Text style={[styles.hint, { color: palette.mutedText }]}>
          {connected ? 'Live NTU measurement received from the ESP32.' : 'Connect to the ESP32 Wi-Fi access point and wait for a valid NTU measurement.'}
        </Text>
      </View>
      <Text style={[styles.hint, { color: palette.mutedText }]}>
        The current conversion curve is a project estimate. To validate NTU accuracy, compare it with known turbidity reference standards and update the ESP32 conversion curve. Capturing arbitrary clear/cloudy ADC values in the app would not calibrate NTU accurately.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 12 },
  body: { fontSize: 13, lineHeight: 19 },
  current: {
    marginTop: 12,
    marginBottom: 12,
    padding: 14,
    borderWidth: 1,
    borderRadius: 14,
  },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  value: { fontSize: 30, fontWeight: '800', marginTop: 6 },
  hint: { fontSize: 12, lineHeight: 18, marginTop: 6 },
});
