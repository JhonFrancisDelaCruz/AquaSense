import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';

const ITEMS = [
  { key: 'monitor', label: 'Monitor', icon: 'activity' },
  { key: 'history', label: 'History', icon: 'history' },
  { key: 'alerts', label: 'Alerts', icon: 'bell' },
  { key: 'settings', label: 'Settings', icon: 'settings' },
];

/**
 * @param {{ active?: 'monitor' | 'history' | 'alerts' | 'settings', onChange?: (key: 'monitor' | 'history' | 'alerts' | 'settings') => void }} props
 */
export default function BottomNav({ active = 'monitor', onChange = () => {} }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const insets = useSafeAreaInsets();
  return (
    <View style={[
      styles.bar,
      {
        height: 64 + insets.bottom,
        paddingBottom: Math.max(insets.bottom, 8),
        backgroundColor: colors.navBg,
        borderTopColor: colors.divider,
      },
    ]}>
      {ITEMS.map((item) => {
        const color = item.key === active ? colors.primary : colors.mutedText;
        return (
          <Pressable
            key={item.key}
            style={styles.item}
            onPress={() => onChange(item.key)}
            accessibilityRole="button"
            accessibilityState={{ selected: item.key === active }}
            accessibilityLabel={item.label}
          >
            <Icon name={item.icon} size={18} color={color} strokeWidth={1.8} />
            <Text style={[styles.label, { color }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 64,
    paddingTop: 8,
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: 'transparent',
  },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48 },
  label: { fontSize: 10, fontWeight: '600' },
});
