import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import Button from './Button';
import Card from './Card';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { normalizeCalibratedNtuValue, normalizeClarityPercentage } from '../services/ntuMeasurements';

function CaptureButton({ title, onPress, disabled, palette }) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={[styles.captureButton, { borderColor: palette.primary, backgroundColor: palette.softSurface, opacity: disabled ? 0.45 : 1 }]}
    >
      <Text style={[styles.captureText, { color: palette.primary }]}>{title}</Text>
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

  const [draftClear, setDraftClear] = useState(null);
  const [draftMuddy, setDraftMuddy] = useState(null);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  const savedClear = Number.isFinite(sensorSettings?.clearNtu) ? sensorSettings.clearNtu : 100;
  const savedMuddy = Number.isFinite(sensorSettings?.muddyNtu) ? sensorSettings.muddyNtu : 500;
  const clearInput = draftClear ?? String(savedClear);
  const muddyInput = draftMuddy ?? String(savedMuddy);
  const ntu = normalizeCalibratedNtuValue(activeLatest);
  const clarity = normalizeClarityPercentage(activeLatest?.clarity_percentage);
  const rawAdc = Number(activeLatest?.raw_adc);
  const hasRawAdc = Number.isInteger(rawAdc) && rawAdc >= 0 && rawAdc <= 4095;
  const apConnected = wifiApStatus === 'connected';
  const sensorReady = apConnected && wifiApSensorValid && ntu !== null;

  const clearValue = Number(clearInput);
  const muddyValue = Number(muddyInput);
  const validDraft = clearInput.trim() !== ''
    && muddyInput.trim() !== ''
    && Number.isFinite(clearValue)
    && Number.isFinite(muddyValue)
    && clearValue >= 0
    && muddyValue <= 3000
    && muddyValue > clearValue;

  const led = ntu === null
    ? { label: 'Waiting for sensor', color: palette.mutedText }
    : ntu <= (validDraft ? clearValue : savedClear)
      ? { label: 'Green · Clear threshold', color: '#22C55E' }
      : ntu >= (validDraft ? muddyValue : savedMuddy)
        ? { label: 'Red · Cloudy threshold', color: '#EF4444' }
        : { label: 'Blue · Between thresholds', color: '#3B82F6' };

  const capture = (setter) => {
    if (!sensorReady) return;
    setter(ntu.toFixed(1));
    setStatusMessage('');
    setErrorMessage('');
  };

  const cancelChanges = () => {
    setDraftClear(null);
    setDraftMuddy(null);
    setStatusMessage('');
    setErrorMessage('');
  };

  const resetDefaults = () => {
    setDraftClear('100');
    setDraftMuddy('500');
    setStatusMessage('Default thresholds loaded. Save to apply them to the ESP32.');
    setErrorMessage('');
  };

  const handleSave = async () => {
    if (saving) return;
    if (!validDraft) {
      setErrorMessage('Enter valid thresholds: Clear NTU must be lower than Cloudy NTU, and both must be between 0 and 3000.');
      setStatusMessage('');
      return;
    }
    if (!apConnected) {
      setErrorMessage('Connect to AquaSense-ESP32 before saving sensor and LED thresholds.');
      setStatusMessage('');
      return;
    }
    setSaving(true);
    setStatusMessage('');
    setErrorMessage('');
    try {
      await updateSensorSettings({ clearNtu: clearValue, muddyNtu: muddyValue });
      setDraftClear(null);
      setDraftMuddy(null);
      setStatusMessage('Thresholds were saved and confirmed by the ESP32.');
    } catch (error) {
      setErrorMessage(error?.message || 'The ESP32 did not confirm the settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Sensor Thresholds & RGB LED" icon="sliders-horizontal" style={styles.card}>
      <View style={[styles.liveCard, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <View style={styles.liveHeader}>
          <Text style={[styles.label, { color: palette.mutedText }]}>LIVE PHYSICAL SENSOR</Text>
          <Text style={[styles.liveState, { color: sensorReady ? palette.success : palette.mutedText }]}>
            {sensorReady ? 'LIVE' : apConnected ? 'NO VALID READING' : 'DISCONNECTED'}
          </Text>
        </View>
        <View style={styles.measurementRow}>
          <View style={styles.measurement}>
            <Text style={[styles.measurementLabel, { color: palette.mutedText }]}>NTU</Text>
            <Text style={[styles.measurementValue, { color: palette.textStrong }]}>{ntu === null ? '—' : ntu.toFixed(1)}</Text>
          </View>
          <View style={styles.measurement}>
            <Text style={[styles.measurementLabel, { color: palette.mutedText }]}>RAW ADC</Text>
            <Text style={[styles.measurementValue, { color: palette.textStrong }]}>{hasRawAdc ? rawAdc.toString() : '—'}</Text>
          </View>
          <View style={styles.measurement}>
            <Text style={[styles.measurementLabel, { color: palette.mutedText }]}>CLARITY</Text>
            <Text style={[styles.measurementValue, { color: palette.textStrong }]}>{clarity === null ? '—' : `${clarity.toFixed(1)}%`}</Text>
          </View>
        </View>
        {!hasRawAdc ? (
          <Text style={[styles.helper, { color: palette.mutedText }]}>
            Raw ADC is not included in the current ESP32 response. NTU and clarity remain sourced from the firmware.
          </Text>
        ) : null}
      </View>

      <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Guided threshold setup</Text>
      <Text style={[styles.helper, { color: palette.mutedText }]}>
        1. Rinse the sensor, place it in your clear-water reference, wait for the live NTU value to settle, then capture it.
      </Text>
      <View style={styles.captureRow}>
        <View style={styles.captureCopy}>
          <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Clear-water reference</Text>
          <Text style={[styles.fieldValue, { color: palette.primary }]}>{clearInput || 'Not set'} NTU</Text>
        </View>
        <CaptureButton title="Capture clear" onPress={() => capture(setDraftClear)} disabled={!sensorReady || saving} palette={palette} />
      </View>
      <Text style={[styles.helper, { color: palette.mutedText }]}>
        2. Rinse the sensor, place it in your cloudy-water reference, wait for the reading to settle, then capture it.
      </Text>
      <View style={styles.captureRow}>
        <View style={styles.captureCopy}>
          <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Cloudy-water reference</Text>
          <Text style={[styles.fieldValue, { color: palette.primary }]}>{muddyInput || 'Not set'} NTU</Text>
        </View>
        <CaptureButton title="Capture cloudy" onPress={() => capture(setDraftMuddy)} disabled={!sensorReady || saving} palette={palette} />
      </View>

      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Fine-tune clear threshold (NTU)</Text>
        <TextInput
          value={clearInput}
          onChangeText={(value) => { setDraftClear(value); setStatusMessage(''); setErrorMessage(''); }}
          keyboardType="decimal-pad"
          accessibilityLabel="Clear water NTU threshold"
          style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
        />
      </View>
      <View style={styles.fieldGroup}>
        <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>Fine-tune cloudy threshold (NTU)</Text>
        <TextInput
          value={muddyInput}
          onChangeText={(value) => { setDraftMuddy(value); setStatusMessage(''); setErrorMessage(''); }}
          keyboardType="decimal-pad"
          accessibilityLabel="Cloudy water NTU threshold"
          style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.surface }]}
        />
      </View>

      <View style={[styles.ledPreview, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <View style={[styles.ledDot, { backgroundColor: led.color }]} />
        <View style={styles.captureCopy}>
          <Text style={[styles.fieldLabel, { color: palette.textStrong }]}>RGB LED preview</Text>
          <Text style={[styles.helper, { color: palette.mutedText }]}>{led.label}</Text>
        </View>
      </View>
      <Text style={[styles.helper, { color: palette.mutedText }]}>
        The ESP32 automatically selects Green, Blue, or Red using these NTU thresholds. The current firmware exposes threshold settings only; separate RGB brightness or manual color controls are not available through its API.
      </Text>

      <View style={styles.actions}>
        <Button title={saving ? 'Saving…' : 'Save to ESP32'} icon="check-circle" loading={saving} disabled={saving || !apConnected || !validDraft} onPress={() => { void handleSave(); }} style={styles.saveButton} />
        <Button title="Cancel" variant="ghost" disabled={saving || (draftClear === null && draftMuddy === null)} onPress={cancelChanges} style={styles.smallButton} />
        <Button title="Reset" variant="ghost" disabled={saving} onPress={resetDefaults} style={styles.smallButton} />
      </View>
      {!apConnected ? (
        <Text style={[styles.helper, { color: palette.mutedText }]}>Connect to AquaSense-ESP32 Wi-Fi to capture readings and save settings.</Text>
      ) : null}
      {statusMessage ? <Text style={[styles.feedback, { color: palette.success }]}>{statusMessage}</Text> : null}
      {errorMessage ? <Text accessibilityRole="alert" style={[styles.feedback, { color: palette.danger }]}>{errorMessage}</Text> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 4 },
  liveCard: { padding: 13, borderWidth: 1, borderRadius: 13, marginBottom: 15 },
  liveHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontSize: 9, fontWeight: '800', letterSpacing: 0.9 },
  liveState: { fontSize: 9, fontWeight: '800', letterSpacing: 0.7 },
  measurementRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginTop: 12 },
  measurement: { flex: 1 },
  measurementLabel: { fontSize: 9, fontWeight: '700', letterSpacing: 0.6 },
  measurementValue: { fontSize: 17, fontWeight: '800', marginTop: 3, fontVariant: ['tabular-nums'] },
  sectionTitle: { fontSize: 13, fontWeight: '800', marginBottom: 7 },
  helper: { fontSize: 10, lineHeight: 15, marginTop: 5 },
  captureRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginVertical: 8 },
  captureCopy: { flex: 1 },
  fieldLabel: { fontSize: 11, fontWeight: '700' },
  fieldValue: { fontSize: 15, fontWeight: '800', marginTop: 3, fontVariant: ['tabular-nums'] },
  captureButton: { borderWidth: 1, borderRadius: 9, paddingHorizontal: 11, paddingVertical: 9 },
  captureText: { fontSize: 10, fontWeight: '800' },
  fieldGroup: { marginTop: 10 },
  input: { height: 42, borderWidth: 1, borderRadius: 9, paddingHorizontal: 12, marginTop: 6, fontSize: 15, fontWeight: '700' },
  ledPreview: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 14 },
  ledDot: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#FFFFFF' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 15 },
  saveButton: { flex: 1 },
  smallButton: { minWidth: 68 },
  feedback: { fontSize: 11, fontWeight: '700', lineHeight: 16, marginTop: 10 },
});
