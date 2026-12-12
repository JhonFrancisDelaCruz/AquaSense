import React, { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Icon from '../components/Icon';
import { getColors, useTheme } from '../constants/theme';

export default function StartupScreen({ onComplete }) {
  const { dark } = useTheme();
  const palette = getColors(dark);

  // Keep a simple static brand screen. No entrance, ripple, bounce, or looping animation.
  useEffect(() => {
    const timeout = setTimeout(() => onComplete?.(), 900);
    return () => clearTimeout(timeout);
  }, [onComplete]);

  return (
    <View style={[styles.screen, { backgroundColor: palette.brandSurface }]}>
      <View style={styles.brandGroup}>
        <View style={[
          styles.logo,
          {
            backgroundColor: dark ? palette.navBg : 'rgba(255,255,255,0.18)',
            borderColor: dark ? palette.border : 'transparent',
          },
        ]}>
          <Icon name="droplets" size={66} color={palette.brandText} />
        </View>
        <Text style={[styles.brand, { color: palette.brandText }]}>AquaSense</Text>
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
  brandGroup: { alignItems: 'center' },
  logo: {
    width: 116,
    height: 116,
    borderRadius: 38,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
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
