import React, { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import Icon from '../components/Icon';
import { getColors, useTheme } from '../constants/theme';

function rippleStyle(value) {
  return {
    opacity: value.interpolate({
      inputRange: [0, 0.2, 1],
      outputRange: [0, 0.32, 0],
    }),
    transform: [{
      scale: value.interpolate({
        inputRange: [0, 1],
        outputRange: [0.85, 1.8],
      }),
    }],
  };
}

export default function StartupScreen({ onComplete }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const [dropOffset] = useState(() => new Animated.Value(-58));
  const [dropOpacity] = useState(() => new Animated.Value(1));
  const [entrance] = useState(() => new Animated.Value(0));
  const [logoScale] = useState(() => new Animated.Value(0.82));
  const [firstRipple] = useState(() => new Animated.Value(0));
  const [secondRipple] = useState(() => new Animated.Value(0));
  const onCompleteRef = useRef(onComplete);
  const animationRef = useRef(null);
  const rippleAnimationsRef = useRef([]);
  const reduceMotionRef = useRef(false);
  const motionChangedRef = useRef(false);
  const completedRef = useRef(false);

  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    let active = true;
    const complete = () => {
      if (completedRef.current) return;
      completedRef.current = true;
      onCompleteRef.current?.();
    };
    const showStaticMark = () => {
      animationRef.current?.stop();
      dropOpacity.setValue(0);
      entrance.setValue(1);
      logoScale.setValue(1);
      firstRipple.setValue(1);
      complete();
    };
    const motionSubscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        motionChangedRef.current = true;
        reduceMotionRef.current = enabled;
        if (enabled) showStaticMark();
      },
    );

    const animateEntrance = async () => {
      try {
        const enabled = await AccessibilityInfo.isReduceMotionEnabled();
        if (!motionChangedRef.current) reduceMotionRef.current = enabled;
      } catch {
        if (!motionChangedRef.current) reduceMotionRef.current = false;
      }
      if (!active) return;
      if (reduceMotionRef.current) {
        showStaticMark();
        return;
      }

      const entranceAnimation = Animated.sequence([
        Animated.timing(dropOffset, {
          toValue: -10,
          duration: 540,
          easing: Easing.bounce,
          useNativeDriver: true,
        }),
        Animated.parallel([
          Animated.timing(dropOpacity, {
            toValue: 0,
            duration: 180,
            useNativeDriver: true,
          }),
          Animated.timing(entrance, {
            toValue: 1,
            duration: 420,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: true,
          }),
          Animated.spring(logoScale, {
            toValue: 1,
            friction: 7,
            tension: 55,
            useNativeDriver: true,
          }),
          Animated.timing(firstRipple, {
            toValue: 1,
            duration: 900,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]),
      ]);
      animationRef.current = entranceAnimation;
      entranceAnimation.start(({ finished }) => {
        if (!finished || !active) return;
        complete();
        const makeRippleLoop = (value) => Animated.loop(Animated.sequence([
          Animated.timing(value, {
            toValue: 0,
            duration: 1,
            useNativeDriver: true,
          }),
          Animated.timing(value, {
            toValue: 1,
            duration: 1700,
            easing: Easing.out(Easing.quad),
            useNativeDriver: true,
          }),
        ]));
        const firstRippleAnimation = makeRippleLoop(firstRipple);
        const secondRippleAnimation = Animated.loop(Animated.sequence([
          Animated.delay(760),
          makeRippleLoop(secondRipple),
        ]));
        rippleAnimationsRef.current = [firstRippleAnimation, secondRippleAnimation];
        firstRippleAnimation.start();
        secondRippleAnimation.start();
      });
    };
    void animateEntrance();

    return () => {
      active = false;
      animationRef.current?.stop();
      rippleAnimationsRef.current.forEach((animation) => animation.stop());
      motionSubscription.remove();
    };
  }, [dropOffset, dropOpacity, entrance, firstRipple, logoScale, secondRipple]);

  return (
    <View style={[styles.screen, { backgroundColor: palette.brandSurface }]}>
      <View style={styles.brandGroup}>
        <View style={styles.markStage}>
          <Animated.View style={[styles.ripple, { borderColor: dark ? palette.border : 'rgba(255,255,255,0.72)' }, rippleStyle(firstRipple)]} />
          <Animated.View style={[styles.ripple, { borderColor: dark ? palette.border : 'rgba(255,255,255,0.72)' }, rippleStyle(secondRipple)]} />
          <Animated.View
            style={[
              styles.fallingDrop,
              {
                opacity: dropOpacity,
                transform: [{ translateY: dropOffset }],
              },
            ]}
          >
            <Svg width={25} height={33} viewBox="0 0 64 84">
              <Path
                d="M32 2C25 15 7 36 7 53a25 25 0 0 0 50 0C57 36 39 15 32 2Z"
                fill={palette.brandText}
              />
            </Svg>
          </Animated.View>
          <Animated.View
            style={[
              styles.logo,
              {
                backgroundColor: dark ? palette.navBg : 'rgba(255,255,255,0.18)',
                borderColor: dark ? palette.border : 'transparent',
                opacity: entrance,
                transform: [{ scale: logoScale }],
              },
            ]}
          >
            <Icon name="droplets" size={66} color={palette.brandText} />
          </Animated.View>
        </View>
        <Animated.Text
          style={[
            styles.brand,
            { color: palette.brandText },
            {
              opacity: entrance,
              transform: [{
                translateY: entrance.interpolate({
                  inputRange: [0, 1],
                  outputRange: [8, 0],
                }),
              }],
            },
          ]}
        >
          AquaSense
        </Animated.Text>
        <Text style={[styles.tagline, { color: palette.brandSubtext }]}>Water quality monitoring</Text>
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
  markStage: {
    width: 236,
    height: 214,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ripple: {
    position: 'absolute',
    width: 142,
    height: 142,
    borderRadius: 71,
    borderWidth: 1.5,
  },
  fallingDrop: {
    position: 'absolute',
    top: 8,
    alignItems: 'center',
  },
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
    marginTop: 7,
  },
  tagline: {
    fontSize: 14,
    letterSpacing: 0.2,
    marginTop: 7,
  },
});
