import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Button from './Button';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';

function StepButton({ label, onPress, palette }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={[styles.stepBtn, { backgroundColor: palette.softSurface, borderColor: palette.border }]}
    >
      <Text style={[styles.stepText, { color: palette.textStrong }]}>{label}</Text>
    </Pressable>
  );
}

function LedRuleRow({ color, label, rangeText, active, palette }) {
  return (
    <View
      style={[
        styles.ledRow,
        {
          backgroundColor: active ? palette.softSurface : 'transparent',
          borderColor: active ? color : palette.border,
        },
      ]}
    >
      <View style={[styles.ledDot, { backgroundColor: color }]} />
      <View style={styles.ledCopy}>
        <Text style={[styles.ledLabel, { color: palette.textStrong }]}>{label}</Text>
        <Text style={[styles.ledRange, { color: palette.mutedText }]}>{rangeText}</Text>
      </View>
      {active ? (
        <View style={[styles.activePill, { backgroundColor: color }]}>
          <Text style={styles.activePillText}>ACTIVE</Text>
        </View>
      ) : null}
    </View>
  );
}

export default function SensorCalibrationSection() {
  const {
    activeLatest,
    wifiApStatus,
    wifiApSensorValid,
    sensorSettings,
    updateSensorSettings,
  } = useAquasense();
  const { dark } = useTheme();
  const palette = getColors(dark);

  const [draftClear, setDraftClear] = useState(null);
  const [draftMuddy, setDraftMuddy] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const clearInput = draftClear ?? String(sensorSettings?.clearNtu ?? 100);
  const muddyInput = draftMuddy ?? String(sensorSettings?.muddyNtu ?? 500);
  const clearVal = Number.isFinite(Number(clearInput)) ? Number(clearInput) : 100;
  const muddyVal = Number.isFinite(Number(muddyInput)) ? Number(muddyInput) : 500;

  const ntu = normalizeCalibratedNtuValue(activeLatest);
  const connected = wifiApStatus === 'connected' && wifiApSensorValid;
  const apConnected = wifiApStatus === 'connected';

  const activeLed = ntu === null
    ? 'blue'
    : ntu <= (sensorSettings?.clearNtu ?? 100)
      ? 'green'
      : ntu >= (sensorSettings?.muddyNtu ?? 500)
        ? 'red'
        : 'blue';

  const adjustValue = (setter, current, delta, min, max) => {
    const base = Number.isFinite(Number(current)) ? Number(current) : min;
    const next = Math.max(min, Math.min(max, Math.round(base + delta)));
    setter(String(next));
    setStatusMessage('');
    setErrorMessage('');
  };

  const handleSave = async () => {
    if (saving) return;
    setSaving(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      await updateSensorSettings({
        clearNtu: clearInput,
        muddyNtu: muddyInput,
      });
      setDraftClear(null);
      setDraftMuddy(null);
      setStatusMessage('RGB LED & sensor thresholds saved to ESP32.');
    } catch (error) {
      setErrorMessage(error?.message || 'Could not save sensor thresholds to ESP32.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setDraftClear('100');
    setDraftMuddy('500');
    setStatusMessage('');
    setErrorMessage('');
  };

  return (
    <Card title="NTU Sensor & RGB LED" icon="sliders-horizontal" style={styles.card}>
      <View style={[styles.current, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <View style={styles.currentHeader}>
          <Text style={[styles.label, { color: palette.mutedText }]}>LIVE TURBIDITY</Text>
          <Text style={[styles.liveState, { color: connected ? palette.success : palette.mutedText }]}>
            {connected ? 'LIVE' : 'OFFLINE'}
          </Text>
        </View>
        <Text style={[styles.value, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
          {ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`}
        </Text>
      </View>

      <Text style={[styles.sectionHeader, { color: palette.mutedText }]}>ESP32 RGB LIGHT TRIGGERS</Text>
      <View style={styles.ledStack}>
        <LedRuleRow
          color="#22C55E"
          label="Green Light · Clear Water"
          rangeText={`0 – ${clearVal} NTU`}
          active={ntu !== null && activeLed === 'green'}
          palette={palette}
        />
        <LedRuleRow
          color="#3B82F6"
          label="Blue Light · Moderate / Standby"
          rangeText={clearVal < muddyVal ? `${clearVal + 1} – ${muddyVal - 1} NTU (or waiting)` : 'Standby'}
          active={activeLed === 'blue'}
          palette={palette}
        />
        <LedRuleRow
          color="#EF4444"
          label="Red Light · Muddy Water"
          rangeText={`${muddyVal} – 3000 NTU`}
          active={ntu !== null && activeLed === 'red'}
          palette={palette}
        />
      </View>

      <View style={[styles.divider, { backgroundColor: palette.divider }]} />

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Green Light Max (Clear NTU)</Text>
        <Text style={[styles.fieldSub, { color: palette.mutedText }]}>
          Green LED turns on at or below this NTU reading.
        </Text>
        <View style={styles.inputRow}>
          <StepButton
            label="-10"
            palette={palette}
            onPress={() => adjustValue(setDraftClear, clearInput, -10, 0, 2990)}
          />
          <TextInput
            value={clearInput}
            onChangeText={(text) => {
              setDraftClear(text);
              setStatusMessage('');
              setErrorMessage('');
            }}
            keyboardType="numeric"
            style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
          />
          <StepButton
            label="+10"
            palette={palette}
            onPress={() => adjustValue(setDraftClear, clearInput, 10, 0, 2990)}
          />
        </View>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Red Light Min (Muddy NTU)</Text>
        <Text style={[styles.fieldSub, { color: palette.mutedText }]}>
          Red LED turns on at or above this NTU reading. Blue lights up in between.
        </Text>
        <View style={styles.inputRow}>
          <StepButton
            label="-25"
            palette={palette}
            onPress={() => adjustValue(setDraftMuddy, muddyInput, -25, 10, 3000)}
          />
          <TextInput
            value={muddyInput}
            onChangeText={(text) => {
              setDraftMuddy(text);
              setStatusMessage('');
              setErrorMessage('');
            }}
            keyboardType="numeric"
            style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
          />
          <StepButton
            label="+25"
            palette={palette}
            onPress={() => adjustValue(setDraftMuddy, muddyInput, 25, 10, 3000)}
          />
        </View>
      </View>

      <View style={styles.actions}>
        <Button
          title={saving ? 'Saving…' : 'Save to ESP32'}
          icon="check-circle"
          loading={saving}
          disabled={saving || !apConnected}
          onPress={() => { void handleSave(); }}
          style={styles.saveBtn}
        />
        <Button
          title="Reset"
          variant="ghost"
          disabled={saving}
          onPress={handleReset}
          style={styles.resetBtn}
        />
      </View>

      {!apConnected ? (
        <Text style={[styles.hint, { color: palette.mutedText }]}>
          Connect to AquaSense-ESP32 Wi-Fi to save RGB light thresholds to the device.
        </Text>
      ) : null}
      {statusMessage ? (
        <Text style={[styles.feedback, { color: palette.success }]}>{statusMessage}</Text>
      ) : null}
      {errorMessage ? (
        <Text accessibilityRole="alert" style={[styles.feedback, { color: palette.danger }]}>{errorMessage}</Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 4 },
  current: {
    marginBottom: 14,
    padding: 14,
    borderWidth: 1,
    borderRadius: 14,
  },
  currentHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 10, fontWeight: '800', letterSpacing: 1 },
  liveState: { fontSize: 10, fontWeight: '800', letterSpacing: 0.8 },
  value: { fontSize: 28, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  sectionHeader: { fontSize: 10, fontWeight: '800', letterSpacing: 1.1, marginBottom: 8 },
  ledStack: { gap: 8 },
  ledRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  ledDot: { width: 12, height: 12, borderRadius: 6 },
  ledCopy: { flex: 1 },
  ledLabel: { fontSize: 13, fontWeight: '700' },
  ledRange: { fontSize: 11, marginTop: 1 },
  activePill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 99 },
  activePillText: { fontSize: 9, fontWeight: '800', color: '#FFFFFF', letterSpacing: 0.6 },
  divider: { height: 1, marginVertical: 16 },
  fieldGroup: { marginTop: 10 },
  fieldLabel: { fontSize: 13, fontWeight: '700' },
  fieldSub: { fontSize: 11, lineHeight: 16, marginTop: 2 },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  stepBtn: {
    height: 42,
    paddingHorizontal: 14,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepText: { fontSize: 13, fontWeight: '700' },
  input: {
    flex: 1,
    height: 42,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  actions: { flexDirection: 'row', gap: 10, marginTop: 16 },
  saveBtn: { flex: 1 },
  resetBtn: { width: 88 },
  hint: { fontSize: 11, lineHeight: 16, marginTop: 10 },
  feedback: { fontSize: 12, fontWeight: '600', marginTop: 10 },
});
