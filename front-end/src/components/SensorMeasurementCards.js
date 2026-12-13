import React from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';

import Badge from './Badge';
import { getColors, useTheme } from '../constants/theme';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';
import { useAquasense } from '../services/useAquasense';

const LOGO_SOURCE = require('../../assets/logo.png');

export default function SensorMeasurementCards({ reading }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { sensorSettings } = useAquasense();
  const clearLimit = Number.isFinite(sensorSettings?.clearNtu) ? sensorSettings.clearNtu : 100;
  const muddyLimit = Number.isFinite(sensorSettings?.muddyNtu) ? sensorSettings.muddyNtu : 500;

  const ntu = normalizeCalibratedNtuValue(reading);
  const cleanliness = normalizeClarityPercentage(reading?.clarity_percentage);
  const waterStatus = ntu === null
    ? 'Waiting'
    : ntu <= clearLimit
      ? 'Good'
      : ntu <= muddyLimit
        ? 'Warning'
        : 'Poor';
  const statusTone = waterStatus === 'Good'
    ? 'green'
    : waterStatus === 'Warning'
      ? 'yellow'
      : waterStatus === 'Poor'
        ? 'red'
        : 'info';
  const barColor = waterStatus === 'Good'
    ? palette.success
    : waterStatus === 'Warning'
      ? palette.warning
      : waterStatus === 'Poor'
        ? palette.danger
        : palette.mutedText;

  return (
    <View style={styles.stack}>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Image source={LOGO_SOURCE} style={styles.logoImage} resizeMode="contain" />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Water Turbidity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>NEPHELOMETRIC TURBIDITY UNITS</Text>
          </View>
          <Badge text={waterStatus} tone={statusTone} />
        </View>

        <View style={styles.readingRow}>
          <Text
            accessibilityLabel={ntu === null ? 'NTU reading unavailable' : `Turbidity ${ntu.toFixed(1)} NTU`}
            style={[styles.sensorValue, { color: ntu === null ? palette.mutedText : palette.textStrong }]}
          >
            {ntu === null ? '--' : ntu.toFixed(1)}
          </Text>
          <Text style={[styles.ntuSuffix, { color: palette.mutedText }]}>NTU</Text>
        </View>

        <View style={[styles.claritySection, { borderTopColor: palette.border }]}>
          <View style={styles.clarityRow}>
            <View>
              <Text style={[styles.clarityLabel, { color: palette.mutedText }]}>Water Cleanliness</Text>
              <Text style={[styles.clarityHint, { color: palette.mutedText }]}>
                ESP32-reported water clarity
              </Text>
            </View>
            <Text
              accessibilityLabel={cleanliness === null ? 'Water cleanliness unavailable' : `Water cleanliness ${cleanliness} percent`}
              style={[styles.clarityValue, { color: cleanliness === null ? palette.mutedText : barColor }]}
            >
              {cleanliness === null ? 'Unavailable' : `${cleanliness.toFixed(1)}%`}
            </Text>
          </View>

          <View
            accessibilityRole="progressbar"
            accessibilityLabel="Water cleanliness progress"
            accessibilityValue={cleanliness === null ? undefined : { min: 0, max: 100, now: cleanliness }}
            style={[styles.progressTrack, { backgroundColor: palette.softSurface, borderColor: palette.border }]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  width: `${cleanliness ?? 0}%`,
                  backgroundColor: barColor,
                },
              ]}
            />
          </View>

          <View style={styles.scaleRow}>
            <Text style={[styles.scaleText, { color: palette.mutedText }]}>1%</Text>
            <Text style={[styles.scaleText, { color: palette.mutedText }]}>50%</Text>
            <Text style={[styles.scaleText, { color: palette.mutedText }]}>100%</Text>
          </View>
        </View>

        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {ntu === null
            ? 'Waiting for a valid NTU reading from the ESP32.'
            : `Clear ≤ ${clearLimit} NTU · Warning ≤ ${muddyLimit} NTU`}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, marginHorizontal: 12 },
  card: { borderWidth: 1, borderRadius: 16, padding: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 11 },
  logoImage: { width: 30, height: 30 },
  headingCopy: { flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: '700' },
  unit: { fontSize: 9, fontWeight: '700', letterSpacing: 0.9 },
  readingRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginTop: 14 },
  sensorValue: { fontSize: 36, lineHeight: 42, fontWeight: '800', fontVariant: ['tabular-nums'] },
  ntuSuffix: { fontSize: 14, fontWeight: '700', letterSpacing: 0.6 },
  claritySection: { marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  clarityRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  clarityLabel: { fontSize: 13, fontWeight: '700' },
  clarityHint: { fontSize: 10, marginTop: 2 },
  clarityValue: { fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  progressTrack: {
    height: 12,
    width: '100%',
    borderRadius: 99,
    borderWidth: StyleSheet.hairlineWidth,
    overflow: 'hidden',
    marginTop: 10,
  },
  progressFill: { height: '100%', borderRadius: 99 },
  scaleRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 5 },
  scaleText: { fontSize: 10, fontWeight: '600', fontVariant: ['tabular-nums'] },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 10 },
});
