import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Button from '../components/Button';
import Icon from '../components/Icon';
import SensorCalibrationSection from '../components/SensorCalibrationSection';
import { getAquaSenseSensorSettings, saveAquaSenseSensorSettings } from '../services/esp32Wifi';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';

function SettingsGroup({ title, subtitle, palette }) {
  return (
    <View style={styles.groupHeading}>
      <Text style={[styles.groupTitle, { color: palette.mutedText }]}>{title}</Text>
      <Text style={[styles.groupSubtitle, { color: palette.mutedText }]}>{subtitle}</Text>
    </View>
  );
}

function RgbThresholdSettings({ palette, deviceId }) {
  const [muddyAdc, setMuddyAdc] = useState(800);
  const [clearAdc, setClearAdc] = useState(1242);
  const [loadingSettings, setLoadingSettings] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = async () => {
    setLoadingSettings(true);
    setError('');
    try {
      const value = await getAquaSenseSensorSettings({ deviceId });
      setMuddyAdc(value.muddy_adc);
      setClearAdc(value.clear_adc);
    } catch (loadError) {
      setError(loadError?.message || 'Connect to ESP32 to load saved thresholds.');
    } finally {
      setLoadingSettings(false);
    }
  };

  const save = async () => {
    setSavingSettings(true);
    setError('');
    setMessage('');
    try {
      await saveAquaSenseSensorSettings({ muddyAdc, clearAdc, deviceId });
      setMessage('Saved on ESP32. LED thresholds are now active.');
    } catch (saveError) {
      setError(saveError?.message || 'Could not save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const adjust = (setter, value, delta) => setter(Math.max(0, Math.min(4095, value + delta)));
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={[styles.description, { color: palette.mutedText }]}>
        Set the raw sensor ADC points that switch the physical LED. Higher ADC means clearer water on this sensor setup. Between thresholds, the last red/green state is held to prevent flicker.
      </Text>
      <View style={[styles.thresholdRow, { borderColor: palette.border }]}>
        <View style={styles.flex}>
          <Text style={[styles.thresholdTitle, { color: palette.textStrong }]}>Red · Muddy at or below</Text>
          <Text style={[styles.description, { color: palette.mutedText }]}>Default muddy threshold</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => adjust(setMuddyAdc, muddyAdc, -25)} style={[styles.stepButton, { borderColor: palette.border }]}><Text style={{ color: palette.text }}>−</Text></Pressable>
        <Text style={[styles.thresholdValue, { color: palette.textStrong }]}>{muddyAdc}</Text>
        <Pressable accessibilityRole="button" onPress={() => adjust(setMuddyAdc, muddyAdc, 25)} style={[styles.stepButton, { borderColor: palette.border }]}><Text style={{ color: palette.text }}>+</Text></Pressable>
      </View>
      <View style={[styles.thresholdRow, { borderColor: palette.border }]}>
        <View style={styles.flex}>
          <Text style={[styles.thresholdTitle, { color: palette.textStrong }]}>Green · Clear at or above</Text>
          <Text style={[styles.description, { color: palette.mutedText }]}>Default clear threshold</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => adjust(setClearAdc, clearAdc, -25)} style={[styles.stepButton, { borderColor: palette.border }]}><Text style={{ color: palette.text }}>−</Text></Pressable>
        <Text style={[styles.thresholdValue, { color: palette.textStrong }]}>{clearAdc}</Text>
        <Pressable accessibilityRole="button" onPress={() => adjust(setClearAdc, clearAdc, 25)} style={[styles.stepButton, { borderColor: palette.border }]}><Text style={{ color: palette.text }}>+</Text></Pressable>
      </View>
      <Text style={[styles.description, { color: palette.mutedText, marginTop: 8 }]}>Blue means standby, provisioning, or an unavailable sensor. Between thresholds, the last red/green state is held to prevent flicker.</Text>
      <Button title={loadingSettings ? 'Loading…' : 'Load ESP32 settings'} icon="refresh-cw" loading={loadingSettings} disabled={loadingSettings || savingSettings} onPress={() => { void load(); }} style={styles.action} />
      <Button title={savingSettings ? 'Saving…' : 'Save LED thresholds'} icon="save" loading={savingSettings} disabled={savingSettings || loadingSettings || clearAdc - muddyAdc < 50} onPress={() => { void save(); }} style={styles.action} />
      {clearAdc - muddyAdc < 50 ? <Text style={[styles.error, { color: palette.danger }]}>Keep at least 50 ADC counts between thresholds.</Text> : null}
      {message ? <Text style={[styles.description, { color: palette.success }]}>{message}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>{error}</Text> : null}
    </View>
  );
}

export default function SettingsScreen({ onOpenAbout }) {
  const { dark, themeMode, setThemeMode } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const { activeDevice, connectLocalDevice } = useDevice();
  const {
    wifiApStatus,
    wifiApError,
    connectWifiAp,
  } = useAquasense();
  const [connecting, setConnecting] = useState(false);
  const [actionError, setActionError] = useState('');

  const reconnect = async () => {
    if (connecting) return;
    setConnecting(true);
    setActionError('');
    try {
      if (!activeDevice) await connectLocalDevice();
      else await connectWifiAp();
    } catch (error) {
      setActionError(error?.message || 'Could not connect to AquaSense.');
    } finally {
      setConnecting(false);
    }
  };

  const connectionText = wifiApStatus === 'connected'
    ? 'Connected'
    : wifiApStatus === 'connecting' || connecting
      ? 'Connecting'
      : wifiApStatus === 'error'
        ? 'Disconnected'
        : 'Not connected';

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 18 }]}
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.header}>
        <Text style={[styles.title, { color: palette.textStrong }]}>Settings</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>Manage your device, sensor, and app experience.</Text>
      </View>

      <SettingsGroup title="DEVICE" subtitle="Connection and device access" palette={palette} />
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="wifi" size={19} color={palette.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>ESP32 Connection</Text>
            <Text style={[styles.description, { color: palette.mutedText }]}>
              {activeDevice?.device_name || 'AquaSense ESP32'} · {connectionText}
            </Text>
          </View>
          <View style={[styles.dot, { backgroundColor: wifiApStatus === 'connected' ? palette.success : palette.danger }]} />
        </View>
        <Text style={[styles.description, { color: palette.mutedText, marginTop: 10 }]}>
          Connect directly to the ESP32. No router or internet is needed.
        </Text>
        <Button
          title={connecting ? 'Connecting…' : activeDevice ? 'Reconnect' : 'Connect to ESP32'}
          icon="wifi"
          loading={connecting}
          disabled={connecting}
          onPress={() => { void reconnect(); }}
          style={styles.action}
        />
        {(actionError || wifiApError) ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {actionError || wifiApError}
          </Text>
        ) : null}
      </View>

      <SettingsGroup title="SENSOR" subtitle="Calibration and physical LED behavior" palette={palette} />
      <SensorCalibrationSection />

      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <Text style={[styles.cardTitle, { color: palette.textStrong }]}>RGB Light & Water Thresholds</Text>
        <Text style={[styles.description, { color: palette.mutedText }]}>Automatic LED: green for clearer readings, red for muddy readings, and blue only during standby, provisioning, or when the sensor is unavailable. Between the two thresholds, the last red/green state is held to prevent flicker.</Text>
        <RgbThresholdSettings palette={palette} deviceId={activeDevice?.device_id || activeDevice?.id} />
      </View>

      <SettingsGroup title="APP PREFERENCES" subtitle="Personalize the AquaSense experience" palette={palette} />
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="palette" size={19} color={palette.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Appearance</Text>
            <Text style={[styles.description, { color: palette.mutedText }]}>Choose how the app looks on your device.</Text>
          </View>
        </View>
        <View style={styles.themeRow}>
          {['system', 'light', 'dark'].map((mode) => {
            const selected = themeMode === mode;
            return (
              <Pressable
                key={mode}
                onPress={() => setThemeMode(mode)}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                style={[
                  styles.themeOption,
                  { backgroundColor: selected ? palette.buttonBg : palette.surface, borderColor: selected ? palette.primary : palette.border },
                ]}
              >
                <Text style={[styles.themeText, { color: selected ? palette.accentText : palette.text }]}>
                  {mode[0].toUpperCase() + mode.slice(1)}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>

      <Pressable
        onPress={onOpenAbout}
        accessibilityRole="button"
        accessibilityLabel="About AquaSense"
        style={[styles.aboutRow, { backgroundColor: palette.card, borderColor: palette.border }]}
      >
        <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
          <Icon name="droplets" size={19} color={palette.primary} />
        </View>
        <View style={[styles.flex, { marginLeft: 12 }]}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>About AquaSense</Text>
          <Text style={[styles.description, { color: palette.mutedText }]}>Research project, system details, and app version.</Text>
        </View>
        <Icon name="chevron-right" size={19} color={palette.mutedText} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 124 },
  header: { marginHorizontal: 18, marginBottom: 18 },
  title: { fontSize: 30, lineHeight: 36, fontWeight: '800', letterSpacing: -0.7 },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 5 },
  groupHeading: { marginHorizontal: 18, marginTop: 10, marginBottom: 1, gap: 3 },
  groupTitle: { fontSize: 10, lineHeight: 14, fontWeight: '800', letterSpacing: 1.25 },
  groupSubtitle: { fontSize: 11, lineHeight: 16 },
  card: { marginHorizontal: 14, marginTop: 9, padding: 17, borderRadius: 20, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  iconWrap: { width: 44, height: 44, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  cardTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  description: { fontSize: 12, lineHeight: 18, marginTop: 4 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  action: { marginTop: 13 },
  error: { fontSize: 11, marginTop: 9, lineHeight: 16 },
  themeRow: { flexDirection: 'row', gap: 9, marginTop: 15 },
  themeOption: { flex: 1, minHeight: 46, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', borderRadius: 13, borderWidth: 1 },
  themeText: { fontSize: 13, fontWeight: '700' },
  thresholdRow: { flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: 1, borderRadius: 11, padding: 10, marginTop: 10 },
  thresholdTitle: { fontSize: 12, fontWeight: '700' },
  thresholdValue: { minWidth: 42, textAlign: 'center', fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stepButton: { width: 30, height: 30, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderRadius: 8 },
  aboutRow: { marginHorizontal: 14, marginTop: 9, marginBottom: 18, padding: 16, minHeight: 78, borderRadius: 20, borderWidth: 1, flexDirection: 'row', alignItems: 'center' },
});
