import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { estimatePossibleFiltrationCycles } from '../services/filtrationCycleEstimate';

export default function FiltrationCycleSection() {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const { activeReadings, activeDeviceId } = useAquasense();

  const prediction = useMemo(
    () => (activeDeviceId
      ? estimatePossibleFiltrationCycles(activeReadings)
      : {
          minimum: null,
          maximum: null,
          message: 'Connect your AquaSense device to estimate possible cycles.',
        }),
    [activeDeviceId, activeReadings],
  );

  const countLabel = prediction.minimum === null
    ? '—'
    : prediction.minimum === prediction.maximum
      ? String(prediction.minimum)
      : `${prediction.minimum}–${prediction.maximum}`;

  return (
    <Card title="Filtration Cycles" icon="repeat">
      <View style={styles.row}>
        <Text
          accessibilityLabel={prediction.minimum === null
            ? 'Possible filtration cycles unavailable'
            : `${countLabel} possible filtration cycles`}
          style={[styles.value, { color: colors.textStrong }]}
        >
          {countLabel}
        </Text>
        <View style={styles.copy}>
          <Text style={[styles.label, { color: colors.textStrong }]}>Possible cycles</Text>
          <Text style={[styles.caption, { color: colors.mutedText }]}>
            Estimated range from sustained water-clarity improvement.
          </Text>
        </View>
      </View>
      <Text style={[styles.message, { color: colors.mutedText }]}>{prediction.message}</Text>
      <Text style={[styles.note, { color: colors.mutedText }]}>
        Estimate only: assumes 4–6 clarity percentage points per cycle. The sensor cannot confirm physical filter passes.
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 8 },
  value: { minWidth: 64, fontSize: 38, lineHeight: 44, fontWeight: '800', fontVariant: ['tabular-nums'] },
  copy: { flex: 1 },
  label: { fontSize: 13, fontWeight: '800' },
  caption: { fontSize: 10, lineHeight: 15, marginTop: 3 },
  message: { fontSize: 10, lineHeight: 15, marginTop: 5 },
  note: { fontSize: 9, lineHeight: 14, marginTop: 5, opacity: 0.85 },
});
