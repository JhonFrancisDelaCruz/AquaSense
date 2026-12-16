import React, { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import TurbidityChart from '../components/TurbidityChart';
import FiltrationEffectivenessSection from '../components/FiltrationEffectivenessSection';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';

const RANGES = [
  { key: 'today', label: 'Today', days: 1 },
  { key: 'week', label: '7 days', days: 7 },
  { key: 'month', label: '30 days', days: 30 },
  { key: 'all', label: 'All', days: null },
];

function displayValue(reading) {
  const ntu = normalizeCalibratedNtuValue(reading);
  return ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`;
}

export default function HistoryScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const { activeDeviceId, offlineReadings, clearLocalHistory, deleteLocalReading } = useAquasense();
  const [range, setRange] = useState('week');
  const [clearing, setClearing] = useState(false);
  const [notice, setNotice] = useState('');
  const [nowMs, setNowMs] = useState(0);

  useEffect(() => {
    const initial = setTimeout(() => setNowMs(Date.now()), 0);
    const timer = setInterval(() => setNowMs(Date.now()), 60000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, []);

  const readings = useMemo(() => {
    const merged = new Map();
    offlineReadings.filter((reading) => reading.source_mode !== 'cloud').forEach((reading) => {
      const key = String(reading.device_reading_id || reading.id);
      if (key) merged.set(key, reading);
    });
    const selected = RANGES.find((item) => item.key === range);
    const cutoff = selected?.days && nowMs > 0 ? nowMs - selected.days * 86400000 : 0;
    return [...merged.values()]
      .filter((reading) => {
        const timestamp = Date.parse(reading.created_at);
        return Number.isFinite(timestamp) && timestamp >= cutoff;
      })
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }, [offlineReadings, range, nowMs]);

  const chartData = useMemo(() => readings
    .map((reading) => {
      const ntu = normalizeCalibratedNtuValue(reading);
      if (ntu === null) return null;
      return { id: reading.device_reading_id || reading.id, timestamp: reading.created_at, value: ntu };
    })
    .filter(Boolean)
    .reverse(), [readings]);


  const clarityChartData = useMemo(() => readings
    .map((reading) => {
      const clarity = normalizeClarityPercentage(reading?.clarity_percentage);
      if (clarity === null) return null;
      return { id: reading.device_reading_id || reading.id, timestamp: reading.created_at, value: clarity };
    })
    .filter(Boolean)
    .reverse(), [readings]);

  const readingGroups = useMemo(() => {
    const groups = new Map();
    readings.forEach((reading) => {
      const date = new Date(reading.created_at);
      const key = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit',
      }).format(date);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(reading);
    });
    return [...groups.entries()].map(([key, items]) => ({
      key,
      label: new Date(`${key}T00:00:00+08:00`).toLocaleDateString('en-PH', {
        timeZone: 'Asia/Manila', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric',
      }),
      items,
    }));
  }, [readings]);

  const deleteOneReading = (reading) => {
    const readingId = reading.device_reading_id || reading.id;
    Alert.alert('Delete this reading?', 'This removes only this saved reading from this phone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try {
          const deleted = await deleteLocalReading(readingId);
          setNotice(deleted ? 'Reading deleted.' : 'Reading was already removed.');
        } catch (error) {
          setNotice(error?.message || 'Could not delete this reading.');
        }
      } },
    ]);
  };

  const clearHistory = () => {
    if (!activeDeviceId || clearing) return;
    Alert.alert('Clear saved readings?', 'This removes the reading history stored on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear',
        style: 'destructive',
        onPress: async () => {
          setClearing(true);
          setNotice('');
          try {
            const count = await clearLocalHistory();
            setNotice(`Deleted ${count} saved reading(s).`);
          } catch (error) {
            setNotice(error?.message || 'Could not clear saved readings.');
          } finally {
            setClearing(false);
          }
        },
      },
    ]);
  };

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 22 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <View>
          <Text style={[styles.brandKicker, { color: palette.primary }]}>AQUASENSE</Text>
          <Text style={[styles.title, { color: palette.textStrong }]}>History</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>{readings.length} saved readings</Text>
        </View>
        <Pressable
          onPress={clearHistory}
          disabled={clearing || readings.length === 0}
          style={[styles.clearButton, { borderColor: palette.danger, opacity: clearing || readings.length === 0 ? 0.45 : 1 }]}
        >
          <Text style={[styles.clearText, { color: palette.danger }]}>{clearing ? 'Clearing…' : 'Clear'}</Text>
        </Pressable>
      </View>

      <View style={styles.rangeRow}>
        {RANGES.map((item) => {
          const selected = item.key === range;
          return (
            <Pressable
              key={item.key}
              onPress={() => setRange(item.key)}
              style={[styles.rangeButton, { backgroundColor: selected ? palette.buttonBg : palette.card }]}
            >
              <Text style={[styles.rangeText, { color: selected ? palette.accentText : palette.text }]}>{item.label}</Text>
            </Pressable>
          );
        })}
      </View>

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Turbidity Trend</Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>ESP32-reported turbidity in NTU</Text>
        {chartData.length ? (
          <TurbidityChart data={chartData} unit="NTU" minValue={0} maxValue={3000} />
        ) : (
          <Text style={[styles.empty, { color: palette.mutedText }]}>No NTU readings in this period.</Text>
        )}
      </View>

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Water Clarity Trend</Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>ESP32-reported clarity in percent</Text>
        {clarityChartData.length ? (
          <TurbidityChart data={clarityChartData} unit="%" minValue={0} maxValue={100} />
        ) : (
          <Text style={[styles.empty, { color: palette.mutedText }]}>No clarity readings in this period.</Text>
        )}
      </View>

      <FiltrationEffectivenessSection />

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.recentHeader}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Readings by Date</Text>
          <Text style={[styles.caption, { color: palette.mutedText }]}>{readings.length} records</Text>
        </View>
        {readingGroups.length ? readingGroups.map((group) => (
          <View key={group.key} style={styles.dateGroup}>
            <Text style={[styles.dateHeading, { color: palette.primary }]}>{group.label}</Text>
            {group.items.map((reading) => {
              const clarity = normalizeClarityPercentage(reading.clarity_percentage);
              return (
                <View key={String(reading.device_reading_id || reading.id)} style={[styles.readingRow, { borderTopColor: palette.border }]}>
                  <View style={styles.flex}>
                    <Text style={[styles.readingDate, { color: palette.textStrong }]}>
                      {new Date(reading.created_at).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: '2-digit', minute: '2-digit' })}
                    </Text>
                    <Text style={[styles.caption, { color: palette.mutedText }]}>
                      {reading.water_status || 'Uncalibrated'} · Clarity: {clarity === null ? 'Unavailable' : `${clarity.toFixed(1)}%`}
                    </Text>
                  </View>
                  <View style={styles.readingActions}>
                    <Text style={[styles.readingValue, { color: palette.textStrong }]}>{displayValue(reading)}</Text>
                    <Pressable onPress={() => deleteOneReading(reading)} accessibilityRole="button" accessibilityLabel="Delete this reading" style={[styles.deleteOne, { borderColor: palette.danger }]}>
                      <Text style={[styles.deleteOneText, { color: palette.danger }]}>Delete</Text>
                    </Pressable>
                  </View>
                </View>
              );
            })}
          </View>
        )) : <Text style={[styles.empty, { color: palette.mutedText }]}>No saved readings in this period.</Text>}
      </View>
      {notice ? <Text style={[styles.notice, { color: palette.mutedText }]}>{notice}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 100 },
  header: { marginHorizontal: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  brandKicker: { fontSize: 9, lineHeight: 13, fontWeight: '800', letterSpacing: 1.5, marginBottom: 3 },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.35 },
  subtitle: { fontSize: 11, marginTop: 3 },
  clearButton: { paddingHorizontal: 13, paddingVertical: 8, borderWidth: 1, borderRadius: 9 },
  clearText: { fontSize: 12, fontWeight: '700' },
  rangeRow: { flexDirection: 'row', gap: 7, marginHorizontal: 12, marginTop: 15 },
  rangeButton: { flex: 1, paddingVertical: 9, alignItems: 'center', borderRadius: 10 },
  rangeText: { fontSize: 11, fontWeight: '600' },
  card: { marginHorizontal: 12, marginTop: 12, padding: 14, borderRadius: 14, borderWidth: 1 },
  cardTitle: { fontSize: 14, fontWeight: '700' },
  caption: { fontSize: 10, marginTop: 3 },
  empty: { fontSize: 12, marginTop: 15, lineHeight: 18 },
  recentHeader: { marginBottom: 4 },
  dateGroup: { marginTop: 14 },
  dateHeading: { fontSize: 12, fontWeight: '800', marginBottom: 4 },
  readingRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, borderTopWidth: 1, marginTop: 8, gap: 10 },
  flex: { flex: 1 },
  readingDate: { fontSize: 11, fontWeight: '600' },
  readingValue: { fontSize: 13, fontWeight: '700' },
  readingActions: { alignItems: 'flex-end', gap: 6 },
  deleteOne: { borderWidth: 1, borderRadius: 7, paddingHorizontal: 8, paddingVertical: 4 },
  deleteOneText: { fontSize: 10, fontWeight: '700' },
  notice: { marginHorizontal: 14, marginTop: 10, fontSize: 11 },
});
