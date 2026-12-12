import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Card from './Card';
import Button from './Button';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import {
  captureAdcReference,
  validateSensorCalibration,
} from '../services/sensorCalibrationMath';
import { normalizeCalibratedNtuValue } from '../services/ntuMeasurements';

function readAdc(reading) {
  const raw = reading?.raw_adc ?? reading?.turbidity_value ?? reading?.adc;
  const value = raw === null || raw === undefined || raw === '' ? NaN : Number(raw);
  return Number.isInteger(value) && value >= 0 && value <= 4095 ? value : null;
}

export default function SensorCalibrationSection() {
  const {
    activeLatest,
    sensorCalibration,
    sensorCalibrationLoading,
    sensorCalibrationError,
    saveSensorCalibrationDraftSettings,
    saveSensorCalibrationSettings,
    clearSensorCalibrationSettings,
    wifiApStatus,
    wifiApSensorValid,
  } = useAquasense();
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const currentAdc = wifiApStatus === 'connected' && wifiApSensorValid
    ? readAdc(activeLatest)
    : null;
  const currentNtu = normalizeCalibratedNtuValue(activeLatest);
  const validation = validateSensorCalibration(sensorCalibration);
  const hasBothReferences = sensorCalibration?.clear_reference_adc !== null
    && sensorCalibration?.clear_reference_adc !== undefined
    && sensorCalibration?.cloudy_reference_adc !== null
    && sensorCalibration?.cloudy_reference_adc !== undefined;

  const capture = async (sample) => {
    if (currentAdc === null || saving) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      const next = captureAdcReference(sensorCalibration, sample, currentAdc);
      const nextValidation = validateSensorCalibration(next);
      if (nextValidation.valid) {
        await saveSensorCalibrationSettings(next);
        setFeedback(`${sample === 'clear' ? 'Clear' : 'Cloudy'} reference saved. Your sensor reference settings have been updated.`);
      } else {
        await saveSensorCalibrationDraftSettings(next);
        setFeedback(`${sample === 'clear' ? 'Clear' : 'Cloudy'} sample saved. Capture the other sample to finish calibration.`);
        if (hasBothReferences || (next.clear_reference_adc !== null && next.cloudy_reference_adc !== null)) {
          setError(nextValidation.error);
        }
      }
    } catch (saveError) {
      setError(saveError?.message || 'Could not save the sensor reference.');
    } finally {
      setSaving(false);
    }
  };

  const reset = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    setFeedback('');
    try {
      await clearSensorCalibrationSettings();
      setFeedback('Custom references cleared. The built-in reference scale is active.');
    } catch (resetError) {
      setError(resetError?.message || 'Could not reset sensor calibration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card title="Clarity Calibration" icon="sliders-horizontal" style={styles.card}>
      <Text style={[styles.body, { color: palette.mutedText }]}>
        Capture the sensor reading with a cloudy sample and a clear sample. AquaSense stores the reference samples internally for sensor calibration. Raw ADC values are not displayed.
      </Text>
      <View style={[styles.current, { backgroundColor: palette.softSurface, borderColor: palette.border }]}>
        <Text style={[styles.label, { color: palette.mutedText }]}>CURRENT TURBIDITY</Text>
        <Text style={[styles.value, { color: currentNtu === null ? palette.mutedText : palette.textStrong }]}>
          {currentNtu === null ? '-- NTU' : `${currentNtu.toFixed(1)} NTU`}
        </Text>
        <Text style={[styles.hint, { color: palette.mutedText }]}>
          {currentAdc !== null ? 'Live, valid reading from the ESP32 Wi-Fi connection.' : 'Connect to the ESP32 Wi-Fi access point and wait for a valid sensor reading before capturing.'}
        </Text>
      </View>
      <View style={styles.referenceRow}>
        <View style={styles.reference}>
          <Text style={[styles.label, { color: palette.mutedText }]}>CLOUDY REFERENCE</Text>
          <Text style={[styles.referenceValue, { color: palette.textStrong }]}>
            {sensorCalibration?.cloudy_reference_adc !== null && sensorCalibration?.cloudy_reference_adc !== undefined ? 'Saved' : 'Not captured'}
          </Text>
          <Button title="Capture cloudy" variant="secondary" height={38} disabled={saving || currentAdc === null} onPress={() => { void capture('cloudy'); }} />
        </View>
        <View style={styles.reference}>
          <Text style={[styles.label, { color: palette.mutedText }]}>CLEAR REFERENCE</Text>
          <Text style={[styles.referenceValue, { color: palette.textStrong }]}>
            {sensorCalibration?.clear_reference_adc !== null && sensorCalibration?.clear_reference_adc !== undefined ? 'Saved' : 'Not captured'}
          </Text>
          <Button title="Capture clear" variant="secondary" height={38} disabled={saving || currentAdc === null} onPress={() => { void capture('clear'); }} />
        </View>
      </View>
      <Text style={[styles.hint, { color: palette.mutedText }]}>
        {validation.valid
          ? 'Sensor reference settings saved and active.'
          : hasBothReferences
            ? validation.error
            : 'Capture both samples in the same lighting and sensor position. Use a representative cloudy sample and a genuinely clear reference sample.'}
      </Text>
      {sensorCalibrationLoading ? <Text style={[styles.hint, { color: palette.mutedText }]}>Loading saved calibration…</Text> : null}
      {sensorCalibrationError ? <Text style={[styles.error, { color: palette.danger }]}>{sensorCalibrationError}</Text> : null}
      {error ? <Text style={[styles.error, { color: palette.danger }]}>{error}</Text> : null}
      {feedback ? <Text style={[styles.success, { color: palette.success }]}>{feedback}</Text> : null}
      <Button title={saving ? 'Saving…' : 'Reset references'} variant="ghost" height={38} disabled={saving || (!sensorCalibration?.clear_reference_adc && !sensorCalibration?.cloudy_reference_adc)} onPress={() => { void reset(); }} />
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { paddingBottom: 14 },
  body: { fontSize: 11, lineHeight: 17, marginTop: 2 },
  current: { borderWidth: 1, borderRadius: 10, padding: 12, marginTop: 12 },
  label: { fontSize: 9, fontWeight: '700', letterSpacing: 0.7 },
  value: { fontSize: 22, fontWeight: '800', marginTop: 5, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 10, lineHeight: 15, marginTop: 8 },
  referenceRow: { flexDirection: 'row', gap: 10, marginTop: 12 },
  reference: { flex: 1, gap: 7 },
  referenceValue: { fontSize: 17, fontWeight: '700', minHeight: 23, fontVariant: ['tabular-nums'] },
  error: { fontSize: 11, lineHeight: 16, marginTop: 8 },
  success: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});