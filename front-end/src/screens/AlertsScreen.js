import React from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import NoDeviceState from '../components/NoDeviceState';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAquasense } from '../services/useAquasense';

function alertTitle(alert) {
  const titles = {
    device_offline: 'Device disconnected',
    device_online: 'Device connected',
    sensor_disconnected: 'Sensor disconnected',
    sensor_uncalibrated: 'Sensor not calibrated',
    filtration_cycle_started: 'Cycle started',
    filtration_cycle_completed: 'Cycle completed',
    cloud_sync_failed: 'Sync failed',
    cloud_sync_successful: 'Sync complete',
  };
  return titles[alert.event_type] || 'Sensor alert';
}

export default function AlertsScreen() {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const {
    activeDeviceId,
    offlineAlerts,
    markLocalAlertRead,
    markAllLocalAlertsRead,
    clearLocalAlert,
  } = useAquasense();

  const clearAll = () => {
    if (!offlineAlerts.length) return;
    Alert.alert('Clear all alerts?', 'This removes alerts saved on this phone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear all',
        style: 'destructive',
        onPress: async () => {
          for (const item of offlineAlerts) await clearLocalAlert(item.id);
        },
      },
    ]);
  };

  const unread = offlineAlerts.filter((item) => !item.is_read).length;

  if (!activeDeviceId) {
    return (
      <View style={[styles.screen, { backgroundColor: palette.background, paddingTop: topInset + 24 }]}>
        <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
        <NoDeviceState />
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.background }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 24 }]}
    >
      <View style={styles.header}>
        <View>
          <Text style={[styles.brandKicker, { color: palette.primary }]}>AQUASENSE</Text>
          <Text style={[styles.title, { color: palette.textStrong }]}>Alerts</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>{unread} unread</Text>
        </View>
        <View style={styles.actions}>
          {unread > 0 ? (
            <Pressable onPress={() => { void markAllLocalAlertsRead(); }}>
              <Text style={[styles.actionText, { color: palette.primary }]}>Mark all read</Text>
            </Pressable>
          ) : null}
          {offlineAlerts.length > 0 ? (
            <Pressable onPress={clearAll}>
              <Text style={[styles.actionText, { color: palette.danger }]}>Clear all</Text>
            </Pressable>
          ) : null}
        </View>
      </View>

      {offlineAlerts.map((item) => (
        <Pressable
          key={item.id}
          onPress={() => { if (!item.is_read) void markLocalAlertRead(item.id); }}
          style={[styles.card, { backgroundColor: palette.card, borderColor: palette.border }]}
        >
          <View style={[styles.iconWrap, { backgroundColor: palette.softSurface }]}>
            <Icon name="bell" size={17} color={palette.primary} />
          </View>
          <View style={styles.body}>
            <Text style={[styles.cardTitle, { color: palette.textStrong }]}>{alertTitle(item)}</Text>
            <Text style={[styles.message, { color: palette.text }]}>{item.message || 'A sensor event was recorded.'}</Text>
            <Text style={[styles.time, { color: palette.mutedText }]}>{new Date(item.created_at).toLocaleString()}</Text>
          </View>
          {!item.is_read ? <View style={[styles.unreadDot, { backgroundColor: palette.primary }]} /> : null}
          <Pressable onPress={() => { void clearLocalAlert(item.id); }} hitSlop={10}>
            <Icon name="x" size={17} color={palette.mutedText} />
          </Pressable>
        </Pressable>
      ))}

      {offlineAlerts.length === 0 ? (
        <View style={styles.empty}>
          <Icon name="check-circle" size={26} color={palette.success} />
          <Text style={[styles.emptyTitle, { color: palette.textStrong }]}>No alerts</Text>
          <Text style={[styles.subtitle, { color: palette.mutedText }]}>You are all caught up.</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingBottom: 100 },
  header: { marginHorizontal: 14, marginBottom: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandKicker: { fontSize: 9, lineHeight: 13, fontWeight: '800', letterSpacing: 1.5, marginBottom: 3 },
  title: { fontSize: 24, fontWeight: '700', letterSpacing: -0.35 },
  subtitle: { fontSize: 11, marginTop: 3 },
  actions: { flexDirection: 'row', gap: 14 },
  actionText: { fontSize: 11, fontWeight: '700' },
  card: { marginHorizontal: 12, marginTop: 8, padding: 13, borderRadius: 13, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconWrap: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1 },
  cardTitle: { fontSize: 12, fontWeight: '700' },
  message: { fontSize: 11, lineHeight: 16, marginTop: 3 },
  time: { fontSize: 9, marginTop: 5 },
  unreadDot: { width: 7, height: 7, borderRadius: 4 },
  empty: { alignItems: 'center', marginTop: 70, gap: 7 },
  emptyTitle: { fontSize: 15, fontWeight: '700' },
});
