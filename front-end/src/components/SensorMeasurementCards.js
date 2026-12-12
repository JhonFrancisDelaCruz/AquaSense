import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
export default function SensorMeasurementCards({ reading }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(reading);
  return (
    <View style={styles.stack}>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="droplet" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Water Turbidity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>NTU</Text>
          </View>
        </View>
        <Text accessibilityLabel={ntu === null ? 'NTU reading unavailable' : `Turbidity ${ntu.toFixed(1)} NTU`}
          style={[styles.sensorValue, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
          {ntu === null ? '--' : ntu.toFixed(1)}
          <Text style={[styles.unit, { color: palette.mutedText }]}> NTU</Text>
        </Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {ntu === null ? 'Waiting for a valid turbidity estimate from the ESP32.'
            : 'Estimated turbidity from the physical sensor. Calibrate with reference solutions for accurate NTU results.'}
        </Text>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  stack: { gap: 10, marginHorizontal: 12 },
  card: { borderWidth: 1, borderRadius: 10, padding: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  headingCopy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700' },
  unit: { fontSize: 10, fontWeight: '600', letterSpacing: 0.8 },
  sensorValue: { fontSize: 30, lineHeight: 38, fontWeight: '800', marginTop: 16, fontVariant: ['tabular-nums'] },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});
