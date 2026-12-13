import React, { useEffect, useState } from 'react';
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

  const [clearInput, setClearInput] = useState(String(sensorSettings?.clearNtu ?? 100));
  const [muddyInput, setMuddyInput] = useState(String(sensorSettings?.muddyNtu ?? 500));
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    setClearInput(String(sensorSettings?.clearNtu ?? 100));
    setMuddyInput(String(sensorSettings?.muddyNtu ?? 500));
  }, [sensorSettings?.clearNtu, sensorSettings?.muddyNtu]);

  const ntu = normalizeCalibratedNtuValue(activeLatest);
  const connected = wifiApStatus === 'connected' && wifiApSensorValid;
  const apConnected = wifiApStatus === 'connected';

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
      const saved = await updateSensorSettings({
        clearNtu: clearInput,
        muddyNtu: muddyInput,
      });
      setClearInput(String(saved.clearNtu));
      setMuddyInput(String(saved.muddyNtu));
      setStatusMessage('Sensor thresholds saved to ESP32.');
    } catch (error) {
      setErrorMessage(error?.message || 'Could not save sensor thresholds to ESP32.');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setClearInput('100');
    setMuddyInput('500');
    setStatusMessage('');
    setErrorMessage('');
  };

  return (
    <Card title="NTU Sensor & Adjustment" icon="sliders-horizontal" style={styles.card}>
      <View style={[styles.current, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <Text style={[styles.label, { color: palette.mutedText }]}>CURRENT TURBIDITY</Text>
        <Text style={[styles.value, { color: ntu === null ? palette.mutedText : palette.textStrong }]}>
          {ntu === null ? '-- NTU' : `${ntu.toFixed(1)} NTU`}
        </Text>
        <Text style={[styles.hint, { color: palette.mutedText }]}>
          {connected
            ? 'Live NTU measurement received from the ESP32.'
            : 'Connect to AquaSense-ESP32 Wi-Fi for live NTU readings.'}
        </Text>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Clear Water Max (NTU)</Text>
        <Text style={[styles.fieldSub, { color: palette.mutedText }]}>
          Readings at or below this value show Good (green LED).
        </Text>
        <View style={styles.inputRow}>
          <StepButton
            label="-10"
            palette={palette}
            onPress={() => adjustValue(setClearInput, clearInput, -10, 0, 2990)}
          />
          <TextInput
            value={clearInput}
            onChangeText={(text) => {
              setClearInput(text);
              setStatusMessage('');
              setErrorMessage('');
            }}
            keyboardType="numeric"
            style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
          />
          <StepButton
            label="+10"
            palette={palette}
            onPress={() => adjustValue(setClearInput, clearInput, 10, 0, 2990)}
          />
        </View>
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Muddy Water Max (NTU)</Text>
        <Text style={[styles.fieldSub, { color: palette.mutedText }]}>
          Readings above Clear and up to this value show Warning; higher shows Poor (red LED).
        </Text>
        <View style={styles.inputRow}>
          <StepButton
            label="-25"
            palette={palette}
            onPress={() => adjustValue(setMuddyInput, muddyInput, -25, 10, 3000)}
          />
          <TextInput
            value={muddyInput}
            onChangeText={(text) => {
              setMuddyInput(text);
              setStatusMessage('');
              setErrorMessage('');
            }}
            keyboardType="numeric"
            style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
          />
          <StepButton
            label="+25"
            palette={palette}
            onPress={() => adjustValue(setMuddyInput, muddyInput, 25, 10, 3000)}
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
          Connect to AquaSense-ESP32 Wi-Fi to apply sensor adjustments on the device.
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
  card: { marginBottom: 12 },
  current: {
    marginBottom: 14,
    padding: 14,
    borderWidth: 1,
    borderRadius: 14,
  },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8 },
  value: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 12, lineHeight: 18, marginTop: 6 },
  fieldGroup: { marginTop: 12 },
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
  feedback: { fontSize: 12, fontWeight: '600', marginTop: 10 },
});
