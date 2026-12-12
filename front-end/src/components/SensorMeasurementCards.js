import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { calculateClarityResult } from '../services/sensorCalibrationMath';
import { useAquasense } from '../services/useAquasense';

export default function SensorMeasurementCards({ reading }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { sensorCalibration } = useAquasense();
  // Only display the actual 12-bit ADC measurement supplied by the ESP32.
  const rawValue = reading?.raw_adc ?? reading?.turbidity_value ?? reading?.adc;
  const numericAdc = rawValue === null || rawValue === undefined || rawValue === ''
    ? NaN : Number(rawValue);
  const rawAdc = Number.isInteger(numericAdc) && numericAdc >= 0 && numericAdc <= 4095
    ? numericAdc : null;
  const clarityResult = calculateClarityResult(rawAdc, sensorCalibration);
  const displayClarity = clarityResult.percentage;
  const estimateRaw = reading?.ntu_estimate;
  const estimateNumber = estimateRaw === null || estimateRaw === undefined || estimateRaw === ''
    ? NaN : Number(estimateRaw);
  const estimatedNtu = reading?.ntu_estimated === true
    && Number.isFinite(estimateNumber) && estimateNumber >= 0 && estimateNumber <= 3000
    ? estimateNumber : null;

  return (
    <View style={styles.stack}>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="activity" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Turbidity Signal</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>RAW ADC</Text>
          </View>
        </View>
        <Text
          accessibilityLabel={rawAdc === null ? 'ADC reading unavailable' : 'Raw ADC reading'}
          style={[styles.sensorValue, { color: rawAdc === null ? palette.mutedText : palette.textStrong }]}
        >
          {rawAdc === null ? '--' : rawAdc.toLocaleString()}
        </Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {rawAdc === null
            ? 'Waiting for a valid raw ADC reading from the ESP32.'
            : 'Real sensor signal · 12-bit ADC · not an NTU measurement.'}
        </Text>
      </View>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="activity" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Estimated Turbidity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>ESTIMATED NTU · NOT CALIBRATED</Text>
          </View>
        </View>
        <Text style={[styles.sensorValue, { color: estimatedNtu === null ? palette.mutedText : palette.textStrong }]}>
          {estimatedNtu === null ? '--' : estimatedNtu.toFixed(1)}
          <Text style={[styles.unit, { color: palette.mutedText }]}> NTU</Text>
        </Text>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {estimatedNtu === null
            ? 'Waiting for the ESP32 to provide an estimate.'
            : 'Calculated from the SEN0189 voltage curve. This is an estimate, not a calibrated or certified NTU measurement.'}
        </Text>
      </View>
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.heading}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="droplet" size={18} color={palette.textStrong} strokeWidth={1.8} />
          </View>
          <View style={styles.headingCopy}>
            <Text style={[styles.title, { color: palette.textStrong }]}>Water Clarity</Text>
            <Text style={[styles.unit, { color: palette.mutedText }]}>RELATIVE REFERENCE SCALE</Text>
          </View>
          <Text
            accessibilityLabel={displayClarity === null ? 'Water clarity unavailable' : `Water clarity ${displayClarity} percent`}
            style={[styles.clarityValue, { color: displayClarity === null ? palette.mutedText : palette.textStrong }]}
          >
            {displayClarity === null ? '--%' : `${displayClarity.toFixed(2)}%`}
          </Text>
        </View>
        <View
          accessibilityRole="progressbar"
          accessibilityLabel="Relative water clarity"
          accessibilityValue={displayClarity === null
            ? { min: 0, max: 100 }
            : { min: 0, max: 100, now: displayClarity }}
          style={[styles.clarityTrack, { backgroundColor: palette.divider }]}
        >
          <View
            style={[
              styles.clarityFill,
              {
                width: displayClarity === null ? '0%' : `${displayClarity}%`,
                backgroundColor: palette.success,
              },
            ]}
          />
        </View>
        <Text style={[styles.caption, { color: palette.mutedText }]}>
          {displayClarity === null
            ? 'Waiting for a valid ADC sensor reading.'
            : clarityResult.calibrationSource === 'captured'
              ? 'Calculated from your saved clear and cloudy ADC samples; not a certified water-quality measurement.'
              : 'Calculated from the built-in reference scale until you capture clear and cloudy samples; not a certified water-quality measurement.'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 10, marginHorizontal: 12 },
  card: { borderWidth: 1, borderRadius: 10, padding: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 8 },
  headingCopy: { flex: 1, gap: 2 },
  title: { fontSize: 14, fontWeight: '700' },
  unit: { fontSize: 9, fontWeight: '600', letterSpacing: 0.8 },
  sensorValue: { fontSize: 28, lineHeight: 36, fontWeight: '700', marginTop: 16, fontVariant: ['tabular-nums'] },
  clarityValue: { fontSize: 20, fontWeight: '800', fontVariant: ['tabular-nums'] },
  clarityTrack: { height: 9, borderRadius: 2, overflow: 'hidden', marginTop: 18 },
  clarityFill: { height: '100%', borderRadius: 2 },
  caption: { fontSize: 11, lineHeight: 16, marginTop: 8 },
});
