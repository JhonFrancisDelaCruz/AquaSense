import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { compareFiltrationReadings, formatSignedValue } from '../services/filtrationEffectiveness';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';

function readingId(reading) {
  return String(reading?.device_reading_id || reading?.id || '');
}

function formatReadingDate(reading) {
  const date = new Date(reading.created_at);
  return date.toLocaleString('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function Metric({ title, before, after, unit, lowerIsBetter = false, colors }) {
  const beforeNumber = Number.isFinite(before) ? before : null;
  const afterNumber = Number.isFinite(after) ? after : null;
  const max = lowerIsBetter
    ? Math.max(beforeNumber || 0, afterNumber || 0, 1)
    : 100;
  const beforeWidth = beforeNumber === null ? 0 : Math.max(0, Math.min(100, beforeNumber / max * 100));
  const afterWidth = afterNumber === null ? 0 : Math.max(0, Math.min(100, afterNumber / max * 100));

  return (
    <View style={styles.metric}>
      <Text style={[styles.metricTitle, { color: colors.textStrong }]}>{title}</Text>
      <View style={styles.metricValues}>
        <Text style={[styles.metricValue, { color: colors.mutedText }]}>
          Before: {beforeNumber === null ? 'Unavailable' : `${beforeNumber.toFixed(1)} ${unit}`}
        </Text>
        <Text style={[styles.metricValue, { color: colors.textStrong }]}>
          After: {afterNumber === null ? 'Unavailable' : `${afterNumber.toFixed(1)} ${unit}`}
        </Text>
      </View>
      <View style={[styles.track, { backgroundColor: colors.trackBg }]}>
        <View style={[styles.bar, { width: `${beforeWidth}%`, backgroundColor: colors.inactive }]} />
      </View>
      <View style={[styles.track, { backgroundColor: colors.trackBg, marginTop: 5 }]}>
        <View style={[styles.bar, { width: `${afterWidth}%`, backgroundColor: colors.success }]} />
      </View>
    </View>
  );
}

export default function FiltrationEffectivenessSection() {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const { offlineReadings, activeDeviceId } = useAquasense();
  const [choosing, setChoosing] = useState(null);
  const [beforeId, setBeforeId] = useState('');
  const [afterId, setAfterId] = useState('');

  const readings = useMemo(() => offlineReadings
    .filter((reading) => reading.source_mode !== 'cloud'
      && Number.isFinite(Date.parse(reading.created_at || '')))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)),
  [offlineReadings]);

  const beforeReading = readings.find((reading) => readingId(reading) === beforeId) || null;
  const afterReading = readings.find((reading) => readingId(reading) === afterId) || null;
  const comparison = compareFiltrationReadings(beforeReading, afterReading);
  const isChronological = Boolean(beforeReading && afterReading
    && Date.parse(afterReading.created_at) > Date.parse(beforeReading.created_at));
  const ready = Boolean(beforeReading && afterReading && beforeId !== afterId && isChronological);
  const ntuResult = comparison?.ntuReduction;
  const clarityResult = comparison?.clarityChange;
  const resultTone = ntuResult === null || ntuResult === undefined
    ? colors.mutedText
    : ntuResult >= 0 ? colors.success : colors.danger;

  const selectReading = (reading) => {
    const id = readingId(reading);
    if (choosing === 'before') setBeforeId(id);
    if (choosing === 'after') setAfterId(id);
    setChoosing(null);
  };

  const selector = (kind, reading) => (
    <Pressable
      onPress={() => setChoosing(kind)}
      accessibilityRole="button"
      style={[styles.selector, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <Text style={[styles.selectorLabel, { color: colors.mutedText }]}>{kind === 'before' ? 'BEFORE FILTRATION' : 'AFTER FILTRATION'}</Text>
      <Text style={[styles.selectorValue, { color: colors.textStrong }]}>
        {reading ? `${normalizeCalibratedNtuValue(reading) === null ? '--' : normalizeCalibratedNtuValue(reading).toFixed(1)} NTU` : 'Choose a saved reading'}
      </Text>
      <Text style={[styles.selectorDate, { color: colors.mutedText }]}>{reading ? formatReadingDate(reading) : 'Tap to select'}</Text>
    </Pressable>
  );

  return (
    <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <View style={styles.heading}>
        <View style={styles.headingText}>
          <Text style={[styles.title, { color: colors.textStrong }]}>Filtration Effectiveness</Text>
          <Text style={[styles.caption, { color: colors.mutedText }]}>Compare two real readings saved on this phone.</Text>
        </View>
        <Text style={[styles.localTag, { color: colors.success, backgroundColor: colors.successBg }]}>OFFLINE</Text>
      </View>

      {!activeDeviceId || readings.length < 2 ? (
        <Text style={[styles.empty, { color: colors.mutedText }]}>Save at least two ESP32 readings to compare filtration results.</Text>
      ) : (
        <>
          <View style={styles.selectors}>
            {selector('before', beforeReading)}
            {selector('after', afterReading)}
          </View>

          {choosing ? (
            <View style={[styles.picker, { borderColor: colors.border, backgroundColor: colors.surface }]}>
              <View style={styles.pickerHeading}>
                <Text style={[styles.pickerTitle, { color: colors.textStrong }]}>
                  Select {choosing === 'before' ? 'before' : 'after'} reading
                </Text>
                <Pressable onPress={() => setChoosing(null)}>
                  <Text style={[styles.cancel, { color: colors.primary }]}>Cancel</Text>
                </Pressable>
              </View>
              {readings.slice(0, 12).map((reading) => {
                const id = readingId(reading);
                const ntu = normalizeCalibratedNtuValue(reading);
                const clarity = normalizeClarityPercentage(reading.clarity_percentage);
                return (
                  <Pressable key={id} onPress={() => selectReading(reading)} style={[styles.option, { borderTopColor: colors.border }]}>
                    <View style={styles.optionText}>
                      <Text style={[styles.optionValue, { color: colors.textStrong }]}>{ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`}</Text>
                      <Text style={[styles.caption, { color: colors.mutedText }]}>{formatReadingDate(reading)} · Clarity {clarity === null ? 'Unavailable' : `${clarity.toFixed(1)}%`}</Text>
                    </View>
                    <Text style={[styles.choose, { color: colors.primary }]}>Select</Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {ready ? (
            <View style={[styles.results, { borderTopColor: colors.border }]}>
              <View style={styles.resultHeader}>
                <Text style={[styles.resultTitle, { color: colors.textStrong }]}>Measured change</Text>
                <Text style={[styles.resultDate, { color: colors.mutedText }]}>After − Before</Text>
              </View>
              <Metric title="Turbidity" before={comparison.beforeNtu} after={comparison.afterNtu} unit="NTU" lowerIsBetter colors={colors} />
              <Text style={[styles.resultValue, { color: resultTone }]}>
                {ntuResult === null ? 'NTU reduction: Unavailable (before value must be above 0)' : `NTU reduction: ${formatSignedValue(ntuResult, '%')}`}
              </Text>
              <Metric title="Water clarity" before={comparison.beforeClarity} after={comparison.afterClarity} unit="%" colors={colors} />
              <Text style={[styles.resultValue, { color: clarityResult === null ? colors.mutedText : clarityResult >= 0 ? colors.success : colors.danger }]}>
                Clarity change: {clarityResult === null ? 'Unavailable' : formatSignedValue(clarityResult, ' percentage points')}
              </Text>
              {beforeId === afterId ? <Text style={[styles.caption, { color: colors.danger }]}>Choose two different readings.</Text> : null}
            </View>
          ) : (
            <Text style={[styles.empty, { color: beforeId && afterId && beforeId === afterId ? colors.danger : colors.mutedText }]}>{beforeId && afterId && beforeId === afterId ? 'Choose two different saved readings.' : beforeReading && afterReading && !isChronological ? 'The after reading must have a later timestamp than the before reading.' : 'Choose a before and an after reading to see the measured change.'}</Text>
          )}
        </>
      )}

      <Text style={[styles.disclaimer, { color: colors.mutedText }]}>
        This comparison shows sensor-measured turbidity and firmware-reported clarity only. It does not confirm a completed filter pass or prove that water is safe to drink.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 12, marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  heading: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 },
  headingText: { flex: 1 },
  title: { fontSize: 14, fontWeight: '800' },
  caption: { fontSize: 10, lineHeight: 15, marginTop: 3 },
  localTag: { fontSize: 9, fontWeight: '800', paddingHorizontal: 7, paddingVertical: 4, borderRadius: 6, overflow: 'hidden' },
  selectors: { flexDirection: 'row', gap: 8, marginTop: 14 },
  selector: { flex: 1, minHeight: 88, padding: 10, borderWidth: 1, borderRadius: 10, justifyContent: 'center' },
  selectorLabel: { fontSize: 8, fontWeight: '800', letterSpacing: 0.5 },
  selectorValue: { fontSize: 12, fontWeight: '700', marginTop: 7 },
  selectorDate: { fontSize: 9, marginTop: 3 },
  picker: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, marginTop: 10 },
  pickerHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10 },
  pickerTitle: { fontSize: 11, fontWeight: '700' },
  cancel: { fontSize: 11, fontWeight: '700' },
  option: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, paddingVertical: 9 },
  optionText: { flex: 1 },
  optionValue: { fontSize: 11, fontWeight: '700' },
  choose: { fontSize: 10, fontWeight: '700', padding: 5 },
  results: { borderTopWidth: 1, marginTop: 14, paddingTop: 12 },
  resultHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  resultTitle: { fontSize: 12, fontWeight: '800' },
  resultDate: { fontSize: 9 },
  metric: { marginTop: 12 },
  metricTitle: { fontSize: 11, fontWeight: '700', marginBottom: 5 },
  metricValues: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 7 },
  metricValue: { fontSize: 9, flexShrink: 1 },
  track: { height: 6, borderRadius: 6, overflow: 'hidden' },
  bar: { height: 6, borderRadius: 6 },
  resultValue: { fontSize: 11, fontWeight: '800', marginTop: 6 },
  empty: { fontSize: 11, lineHeight: 17, marginTop: 14 },
  disclaimer: { fontSize: 9, lineHeight: 14, marginTop: 14 },
});
