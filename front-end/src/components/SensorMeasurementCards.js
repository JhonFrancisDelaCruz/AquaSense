import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';
import Badge from './Badge';
export default function SensorMeasurementCards({ reading }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const ntu = normalizeCalibratedNtuValue(reading);
  // Match the ESP32 NTU-first status and derive clarity from NTU, never ADC fields.
  const clarity = ntu === null ? null : Math.max(0, Math.min(100, (1 - ntu / 3000) * 100));
  const waterStatus = ntu === null ? 'Waiting' : ntu <= 100 ? 'Good' : ntu <= 500 ? 'Warning' : 'Poor';
  const statusTone = waterStatus === 'Good' ? 'green' : waterStatus === 'Warning' ? 'yellow' : waterStatus === 'Poor' ? 'red' : 'info';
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
        <View style={styles.clarityRow}>
          <View>
            <Text style={[styles.clarityLabel, { color: palette.mutedText }]}>Water clarity</Text>
            <Text style={[styles.clarityValue, { color: clarity === null ? palette.mutedText : palette.textStrong }]}>
              {clarity === null ? '--' : `${clarity.toFixed(0)}%`}
            </Text>
          </View>
          <Badge text={waterStatus} tone={statusTone} />
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Water clarity progress"
          accessibilityValue={{ min: 0, max: 100, now: clarity ?? 0 }}
          style={[styles.progressTrack, { backgroundColor: palette.softSurface }]}
        >
          <View
            style={[
              styles.progressFill,
              {
                width: `${clarity ?? 0}%`,
                backgroundColor: waterStatus === 'Good'
                  ? palette.success
                  : waterStatus === 'Warning'
                    ? palette.warning
                    : waterStatus === 'Poor'
                      ? palette.danger
                      : palette.mutedText,
              },
            ]}
          />
        </View>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {ntu === null ? 'Waiting for a valid turbidity estimate from the ESP32.'
            : 'Water status and the clarity indicator are derived from the calculated NTU estimate.'}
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
  clarityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#80808055' },
  clarityLabel: { fontSize: 11 },
  clarityValue: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  progressTrack: { height: 8, width: '100%', borderRadius: 99, overflow: 'hidden', marginTop: 10 },
  progressFill: { height: '100%', borderRadius: 99 },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});
