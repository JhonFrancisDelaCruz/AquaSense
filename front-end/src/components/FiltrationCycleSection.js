import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeClarityPercentage } from '../services/ntuMeasurements';

// Prediction settings. These are conservative software estimates, not sensor calibration.
const SAMPLE_WINDOW = 5;
const STABILITY_RANGE_PERCENT = 3;
const NOISE_DEADBAND_PERCENT = 3;
const CLARITY_GAIN_PER_ESTIMATED_CYCLE = 5;

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function getStableWindow(readings) {
  if (readings.length < SAMPLE_WINDOW) return null;
  const values = readings.slice(-SAMPLE_WINDOW)
    .map((reading) => normalizeClarityPercentage(reading?.clarity_percentage));
  if (values.some((value) => value === null)) return null;
  const spread = Math.max(...values) - Math.min(...values);
  if (spread > STABILITY_RANGE_PERCENT) return null;
  return median(values);
}

function estimateCycles(readings) {
  const valid = (Array.isArray(readings) ? readings : [])
    .filter((reading) => Number.isFinite(Date.parse(reading?.created_at || ''))
      && normalizeClarityPercentage(reading?.clarity_percentage) !== null)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));

  if (valid.length < SAMPLE_WINDOW * 2) {
    return { count: null, message: 'Collecting enough real clarity readings.' };
  }

  const baseline = getStableWindow(valid.slice(0, SAMPLE_WINDOW));
  const latest = getStableWindow(valid);
  if (baseline === null || latest === null) {
    return { count: null, message: 'Waiting for stable readings; small fluctuations are ignored.' };
  }

  const improvement = latest - baseline;
  if (improvement <= NOISE_DEADBAND_PERCENT) {
    return { count: 0, message: 'No meaningful, stable clarity improvement detected yet.' };
  }

  const count = Math.floor(
    (improvement - NOISE_DEADBAND_PERCENT) / CLARITY_GAIN_PER_ESTIMATED_CYCLE,
  );
  return {
    count,
    message: `Based on ${improvement.toFixed(1)} percentage points of stable clarity improvement.`,
  };
}

export default function FiltrationCycleSection() {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const { activeReadings, activeDeviceId } = useAquasense();
  const prediction = useMemo(
    () => (activeDeviceId
      ? estimateCycles(activeReadings)
      : { count: null, message: 'Connect your AquaSense device to estimate cycles.' }),
    [activeDeviceId, activeReadings],
  );

  return (
    <Card title="Filtration Cycles" icon="repeat">
      <View style={styles.row}>
        <Text style={[styles.value, { color: colors.textStrong }]}>
          {prediction.count === null ? '—' : String(prediction.count)}
        </Text>
        <View style={styles.copy}>
          <Text style={[styles.label, { color: colors.textStrong }]}>Estimated cycles</Text>
          <Text style={[styles.caption, { color: colors.mutedText }]}>
            Predicted from sustained clarity improvement, not every sensor change.
          </Text>
        </View>
      </View>
      <Text style={[styles.message, { color: colors.mutedText }]}>{prediction.message}</Text>
      <Text style={[styles.note, { color: colors.mutedText }]}>
        Estimate only. A clarity sensor cannot confirm the number of physical filter passes.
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
