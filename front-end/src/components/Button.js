import React from 'react';
import { ActivityIndicator, Pressable, Text, StyleSheet } from 'react-native';
import Icon from './Icon';
import { getColors, useTheme } from '../constants/theme';

// variant: 'primary' (filled accent) | 'ghost' (outlined)
export default function Button({
  title,
  icon,
  variant = 'primary',
  onPress,
  disabled,
  loading = false,
  style,
  height = 48,
}) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const primary = variant === 'primary';
  const fg = primary ? palette.accentText : palette.textStrong;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled || loading, busy: loading }}
      style={({ pressed }) => [
        styles.base,
        { height },
        primary ? { backgroundColor: palette.buttonBg } : [styles.ghost, { backgroundColor: palette.softSurface, borderColor: palette.buttonBorder }],
        (disabled || loading) && styles.disabled,
        pressed && !disabled && !loading && { opacity: 0.9, transform: [{ scale: 0.985 }] },
        style,
      ]}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Icon name={icon} size={18} color={fg} /> : null}
      <Text style={[styles.text, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 14,
  },
  ghost: { borderWidth: 1 },
  disabled: { opacity: 0.5 },
  text: { fontSize: 14, fontWeight: '600' },
});
