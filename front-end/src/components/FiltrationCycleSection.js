import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { estimateNtuCycleRecommendation } from '../services/filtrationRecommendation';
import { getFiltrationCycles } from '../services/filtrationCycles';
import { getValidCompletedCycles } from '../services/filtrationCycleRecords';

export default function FiltrationCycleSection() {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const { activeDeviceId } = useAquasense();
  const [cycles, setCycles] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!activeDeviceId) {
      setCycles([]);
      setError('');
      setLoading(false);
      return () => { active = false; };
    }
    setLoading(true);
    setError('');
    getFiltrationCycles({ deviceId: activeDeviceId })
      .then((records) => {
        if (active) setCycles(Array.isArray(records) ? records : []);
      })
      .catch((loadError) => {
        if (active) setError(loadError?.message || 'Could not load saved filtration measurements.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [activeDeviceId]);

  const completedRecords = cycles.filter((cycle) => cycle?.status === 'completed');
  const completed = getValidCompletedCycles(completedRecords, activeDeviceId);
  const recommendation = estimateNtuCycleRecommendation({ deviceId: activeDeviceId, cycles: completed });
  const estimatedRemaining = recommendation.status === 'estimated'
    || recommendation.status === 'target_reached'
    ? recommendation.estimatedRemainingCycles
    : null;

  return (
    <Card title="Filtration Cycle Estimate" icon="repeat">
      <View style={styles.row}>
        <Text style={[styles.value, { color: colors.textStrong }]}>
          {loading ? '…' : estimatedRemaining === null ? '—' : String(estimatedRemaining)}
        </Text>
        <View style={styles.copy}>
          <Text style={[styles.label, { color: colors.textStrong }]}>Estimated additional cycles</Text>
          <Text style={[styles.caption, { color: colors.mutedText }]}>
            Based on saved completed-cycle NTU measurements.
          </Text>
        </View>
      </View>
      {error ? <Text accessibilityRole="alert" style={[styles.message, { color: colors.danger }]}>{error}</Text> : null}
      {!error && !loading && estimatedRemaining === null ? (
        <Text style={[styles.message, { color: colors.mutedText }]}>{recommendation.reason}</Text>
      ) : null}
      {!error && estimatedRemaining !== null ? (
        <Text style={[styles.message, { color: colors.mutedText }]}>
          {recommendation.reason} This is an estimate, not a water-safety result.
        </Text>
      ) : null}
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
});
