import React, { useEffect } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { getColors, useTheme } from '../constants/theme';

const LOGO_SOURCE = require('../../assets/logo.png');

export default function StartupScreen({ onComplete }) {
  const { dark } = useTheme();
  const palette = getColors(dark);

  // Keep the startup screen static and brief.
  useEffect(() => {
    const timeout = setTimeout(() => onComplete?.(), 900);
    return () => clearTimeout(timeout);
  }, [onComplete]);

  return (
    <View style={[styles.screen, { backgroundColor: palette.brandSurface }]}>
      <View style={styles.brandGroup}>
        <Image
          source={LOGO_SOURCE}
          style={styles.logo}
          resizeMode="contain"
        />

        <Text style={[styles.brand, { color: palette.brandText }]}>
          AquaSense
        </Text>

        <Text style={[styles.tagline, { color: palette.brandSubtext }]}>
          Water quality monitoring
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandGroup: {
    alignItems: 'center',
  },
  logo: {
    width: 160,
    height: 160,
  },
  brand: {
    fontSize: 33,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 18,
  },
  tagline: {
    fontSize: 14,
    letterSpacing: 0.2,
    marginTop: 7,
  },
});
