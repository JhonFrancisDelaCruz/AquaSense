import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Badge from '../components/Badge';
import Button from '../components/Button';
import Icon from '../components/Icon';
import SensorCalibrationSection from '../components/SensorCalibrationSection';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';

function SettingsGroup({ title, subtitle, palette }) {
  return (
    <View style={styles.groupHeading}>
      <Text style={[styles.groupTitle, { color: palette.primary }]}>{title}</Text>
      {subtitle ? <Text style={[styles.groupSubtitle, { color: palette.mutedText }]}>{subtitle}</Text> : null}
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

  const isConnected = wifiApStatus === 'connected';
  const isConnecting = wifiApStatus === 'connecting' || connecting;
  const connectionText = isConnected
    ? 'Connected'
    : isConnecting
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
        <Text style={[styles.brandKicker, { color: palette.primary }]}>AQUASENSE</Text>
        <Text style={[styles.title, { color: palette.textStrong }]}>Settings</Text>
        <Text style={[styles.subtitle, { color: palette.mutedText }]}>
          Manage your ESP32 Wi-Fi connection, RGB LED thresholds, and app appearance.
        </Text>
      </View>

      <SettingsGroup
        title="ESP32 CONNECTION"
        subtitle="Direct offline Wi-Fi Access Point"
        palette={palette}
      />
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="wifi" size={19} color={palette.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>
              {activeDevice?.device_name || 'AquaSense-ESP32'}
            </Text>
            <Text style={[styles.description, { color: palette.mutedText }]}>
              SSID: AquaSense-ESP32 · IP: 192.168.4.1
            </Text>
          </View>
          <Badge
            text={connectionText}
            tone={isConnected ? 'green' : isConnecting ? 'yellow' : 'info'}
          />
        </View>
        <Button
          title={isConnecting ? 'Connecting…' : activeDevice ? 'Reconnect' : 'Connect to ESP32'}
          icon="wifi"
          loading={isConnecting}
          disabled={isConnecting}
          onPress={() => { void reconnect(); }}
          style={styles.action}
        />
        {(actionError || wifiApError) ? (
          <Text accessibilityRole="alert" style={[styles.error, { color: palette.danger }]}>
            {actionError || wifiApError}
          </Text>
        ) : null}
      </View>

      <SettingsGroup
        title="SENSOR & RGB LIGHTS"
        subtitle="Capture clear and cloudy reference readings to set the ESP32 LED thresholds"
        palette={palette}
      />
      <View style={styles.sectionWrap}>
        <SensorCalibrationSection />
      </View>

      <SettingsGroup
        title="APPEARANCE"
        subtitle="Choose how AquaSense looks on your phone"
        palette={palette}
      />
      <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
        <View style={styles.row}>
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="sliders" size={19} color={palette.primary} />
          </View>
          <View style={styles.flex}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>Theme Mode</Text>
            <Text style={[styles.description, { color: palette.mutedText }]}>
              Switch between System, Light, and Dark themes.
            </Text>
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

      <SettingsGroup title="ABOUT" subtitle="Research info and app version" palette={palette} />
      <Pressable
        onPress={onOpenAbout}
        accessibilityRole="button"
        accessibilityLabel="About AquaSense"
        style={[styles.aboutRow, { backgroundColor: palette.card, borderColor: palette.border }]}
      >
        <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
          <Icon name="info" size={19} color={palette.primary} />
        </View>
        <View style={[styles.flex, { marginLeft: 12 }]}>
          <Text style={[styles.cardTitle, { color: palette.textStrong }]}>About AquaSense</Text>
          <Text style={[styles.description, { color: palette.mutedText }]}>
            Research objectives, hardware details, team, and version.
          </Text>
        </View>
        <Icon name="chevronRight" size={19} color={palette.mutedText} />
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 124 },
  header: { marginHorizontal: 14, marginBottom: 12 },
  brandKicker: { fontSize: 9, lineHeight: 13, fontWeight: '800', letterSpacing: 1.5, marginBottom: 3 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '800', letterSpacing: -0.35 },
  subtitle: { fontSize: 13, lineHeight: 19, marginTop: 5 },
  groupHeading: { marginHorizontal: 16, marginTop: 18, marginBottom: 6, gap: 2 },
  groupTitle: { fontSize: 10, lineHeight: 14, fontWeight: '800', letterSpacing: 1.25 },
  groupSubtitle: { fontSize: 11, lineHeight: 16 },
  sectionWrap: { marginHorizontal: 14 },
  card: { marginHorizontal: 14, padding: 16, borderRadius: 18, borderWidth: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  iconWrap: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  flex: { flex: 1 },
  cardTitle: { fontSize: 15, lineHeight: 21, fontWeight: '700' },
  description: { fontSize: 12, lineHeight: 17, marginTop: 2 },
  action: { marginTop: 14 },
  error: { fontSize: 11, marginTop: 9, lineHeight: 16 },
  themeRow: { flexDirection: 'row', gap: 9, marginTop: 14 },
  themeOption: { flex: 1, minHeight: 44, paddingVertical: 11, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1 },
  themeText: { fontSize: 13, fontWeight: '700' },
  aboutRow: { marginHorizontal: 14, marginBottom: 18, padding: 16, minHeight: 74, borderRadius: 18, borderWidth: 1, flexDirection: 'row', alignItems: 'center' },
});
