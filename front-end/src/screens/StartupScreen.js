import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { getColors, useTheme } from '../constants/theme';

const LOGO_SOURCE = require('../../assets/logo.png');

const REVEAL_MS = 480;
const RIPPLE_MS = 1200;
const SECOND_RIPPLE_DELAY_MS = 260;
const HOLD_MS = 350;
const REDUCED_MOTION_HOLD_MS = 600;

const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

function useRipple(delay) {
  const value = useRef(new Animated.Value(0)).current;
  const animation = useMemo(
    () =>
      Animated.sequence([
        Animated.delay(delay),
        Animated.timing(value, {
          toValue: 1,
          duration: RIPPLE_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: true,
        }),
      ]),
    [delay, value]
  );
  return { value, animation };
}

function Ripple({ progress, size, color }) {
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.ripple,
        {
          width: size,
          height: size,
          borderRadius: size / 2,
          borderColor: color,
          opacity: progress.interpolate({
            inputRange: [0, 0.15, 1],
            outputRange: [0, 0.3, 0],
          }),
          transform: [
            {
              scale: progress.interpolate({
                inputRange: [0, 1],
                outputRange: [0.7, 2.1],
              }),
            },
          ],
        },
      ]}
    />
  );
}

/**
 * Props
 * - onComplete: called once when the intro has played and `ready` is true
 * - ready: set to false while real startup work (auth, fonts, storage) is
 *   still running; the splash waits for it. Defaults to true.
 */
export default function StartupScreen({ onComplete, ready = true }) {
  const { dark } = useTheme();
  const palette = useMemo(() => getColors(dark), [dark]);
  const { width, height } = useWindowDimensions();

  // Scale with the screen, but keep sensible bounds on phones and tablets.
  const base = Math.min(width, height);
  const logoSize = clamp(base * 0.28, 96, 140);
  const brandSize = clamp(base * 0.062, 22, 28);
  const taglineSize = clamp(base * 0.034, 12, 14);

  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  const [reduceMotion, setReduceMotion] = useState(null);
  const [introDone, setIntroDone] = useState(false);
  const hasFinished = useRef(false);

  const reveal = useRef(new Animated.Value(0)).current;
  const rippleA = useRipple(0);
  const rippleB = useRipple(SECOND_RIPPLE_DELAY_MS);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => mounted && setReduceMotion(Boolean(enabled)))
      .catch(() => mounted && setReduceMotion(false));
    return () => {
      mounted = false;
    };
  }, []);

  // Play the intro once the motion preference is known.
  useEffect(() => {
    if (reduceMotion === null) return undefined;

    if (reduceMotion) {
      reveal.setValue(1);
      const timeout = setTimeout(() => setIntroDone(true), REDUCED_MOTION_HOLD_MS);
      return () => clearTimeout(timeout);
    }

    const sequence = Animated.parallel([
      Animated.timing(reveal, {
        toValue: 1,
        duration: REVEAL_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      rippleA.animation,
      rippleB.animation,
    ]);

    let holdTimeout;

sequence.start(({ finished }) => {
  if (finished) {
    holdTimeout = setTimeout(() => {
      setIntroDone(true);
    }, HOLD_MS);
  }
});

return () => {
  sequence.stop();

  if (holdTimeout) {
    clearTimeout(holdTimeout);
  }
};
  }, [reduceMotion, reveal, rippleA.animation, rippleB.animation]);

  // Hand off only when the intro has played AND the app is ready.
  useEffect(() => {
    if (introDone && ready && !hasFinished.current) {
      hasFinished.current = true;
      onCompleteRef.current?.();
    }
  }, [introDone, ready]);

  const logoStyle = {
    opacity: reveal,
    transform: [
      {
        scale: reveal.interpolate({ inputRange: [0, 1], outputRange: [0.9, 1] }),
      },
    ],
  };

  const textStyle = {
    opacity: reveal.interpolate({
      inputRange: [0.45, 1],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    }),
    transform: [
      {
        translateY: reveal.interpolate({ inputRange: [0, 1], outputRange: [6, 0] }),
      },
    ],
  };

  return (
    <View
      style={[styles.screen, { backgroundColor: palette.brandSurface }]}
      accessible
      accessibilityRole="header"
      accessibilityLabel="AquaSense, water quality monitoring"
    >
      <StatusBar
        barStyle={dark ? 'light-content' : 'dark-content'}
        backgroundColor={palette.brandSurface}
        translucent={false}
      />

      <View style={styles.brandGroup}>
        <View
          style={[
            styles.logoWrap,
            { width: logoSize * 1.4, height: logoSize * 1.4 },
          ]}
        >
          <Ripple progress={rippleA.value} size={logoSize} color={palette.brandSubtext} />
          <Ripple progress={rippleB.value} size={logoSize} color={palette.brandSubtext} />
          <Animated.Image
            source={LOGO_SOURCE}
            style={[{ width: logoSize, height: logoSize }, logoStyle]}
            resizeMode="contain"
            accessibilityIgnoresInvertColors
          />
        </View>

        <Animated.View style={[styles.textGroup, textStyle]}>
          <Text
            style={[
              styles.brand,
              { color: palette.brandText, fontSize: brandSize },
            ]}
            maxFontSizeMultiplier={1.15}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            AquaSense
          </Text>
          <Text
            style={[
              styles.tagline,
              { color: palette.brandSubtext, fontSize: taglineSize },
            ]}
            maxFontSizeMultiplier={1.15}
            numberOfLines={1}
          >
            Water quality monitoring
          </Text>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
  },
  brandGroup: {
    alignItems: 'center',
  },
  logoWrap: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  ripple: {
    position: 'absolute',
    borderWidth: 1.5,
  },
  textGroup: {
    alignItems: 'center',
    marginTop: 2,
  },
  brand: {
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  tagline: {
    letterSpacing: 0.2,
    marginTop: 6,
    opacity: 0.9,
  },
});