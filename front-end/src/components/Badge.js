import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { getColors, useTheme } from '../constants/theme';

export default function Badge({ text, tone = 'green', style }) {
  const { dark } = useTheme();
  const colors = getColors(dark);
  const toneColors = {
    green: [colors.successBg, colors.success],
    yellow: [colors.warningBg, colors.warning],
    red: [colors.dangerBg, colors.danger],
    info: [colors.badgeInfoBg, colors.badgeInfoText],
  };
  const palette = toneColors[tone] || toneColors.green;
  return (
    <View style={[styles.badge, { backgroundColor: palette[0], borderColor: colors.border }, style]}>
      <Text style={[styles.text, { color: palette[1] }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderWidth: 1, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 2 },
  text: { fontSize: 11, fontWeight: '500' },
});
