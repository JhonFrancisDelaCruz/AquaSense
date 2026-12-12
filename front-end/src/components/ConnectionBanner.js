import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';

export default function ConnectionBanner() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const { activeDeviceId, wifiApStatus, wifiApError, connectWifiAp } = useAquasense();
  const [connecting, setConnecting] = useState(false);

  if (!activeDeviceId) return null;

  const connected = wifiApStatus === 'connected';
  const connect = async () => {
    if (connecting) return;
    setConnecting(true);
    try { await connectWifiAp(); }
    catch (error) { console.warn('[Wi-Fi] Connection failed:', error?.message || error); }
    finally { setConnecting(false); }
  };

  return (
    <View style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}>
      <View style={styles.row}>
        <Icon name="wifi" size={17} color={connected ? palette.success : palette.warning} />
        <View style={styles.textWrap}>
          <Text style={[styles.title, { color: palette.textStrong }]}>
            {connected ? 'ESP32 Connected' : connecting || wifiApStatus === 'connecting' ? 'Connecting to ESP32' : 'ESP32 Disconnected'}
          </Text>
          <Text style={[styles.sub, { color: palette.mutedText }]}>
            {connected ? 'Live sensor readings · Direct Wi-Fi' : wifiApError || 'Connect to AquaSense Wi-Fi to receive live readings.'}
          </Text>
        </View>
        {connected ? <View style={[styles.dot, { backgroundColor: palette.success }]} /> : null}
      </View>
      {!connected ? (
        <Button
          title={connecting ? 'Connecting…' : 'Connect to ESP32'}
          icon="wifi"
          loading={connecting}
          disabled={connecting}
          onPress={() => { void connect(); }}
          height={38}
          style={styles.button}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { marginHorizontal: 12, marginBottom: 10, borderRadius: 14, borderWidth: 1, padding: 12 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  textWrap: { flex: 1 },
  title: { fontSize: 12, fontWeight: '700' },
  sub: { fontSize: 10, lineHeight: 15, marginTop: 2 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  button: { marginTop: 9 },
});
