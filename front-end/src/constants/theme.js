import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useColorScheme } from 'react-native';

// Light mode uses a clean, high-contrast surface system. Keep it independent
// from dark mode so changing Appearance actually changes the whole interface.
export const lightColors = {
  primary: '#2563EB',
  brandSurface: '#EFF6FF',
  brandText: '#1E40AF',
  accentText: '#FFFFFF',
  brandSubtext: '#64748B',
  accent: '#0284C7',
  value: '#1E293B',
  background: '#F8FAFC',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  mintCard: '#ECFDF5',
  text: '#64748B',
  textStrong: '#1E293B',
  muted: '#64748B',
  mutedText: '#64748B',
  inactive: '#94A3B8',
  navBg: '#FFFFFF',
  grid: '#E2E8F0',
  border: '#E2E8F0',
  buttonBorder: '#CBD5E1',
  divider: '#E2E8F0',
  link: '#2563EB',
  buttonBg: '#2563EB',
  softSurface: '#EFF6FF',
  success: '#10B981',
  successBg: '#ECFDF5',
  danger: '#DC2626',
  dangerBg: '#FEF2F2',
  warning: '#D97706',
  warningBg: '#FFFBEB',
  neutralBg: '#F1F5F9',
  neutralText: '#64748B',
  neutralIndicator: '#2563EB',
  trackBg: '#E2E8F0',
  switchTrack: '#CBD5E1',
  switchThumb: '#FFFFFF',
  badgeGreenBg: '#ECFDF5',
  badgeGreenText: '#047857',
  badgeInfoBg: '#EFF6FF',
  badgeInfoText: '#1D4ED8',
};

export const darkColors = {
  primary: '#0EA5E9',
  brandSurface: '#172B3A',
  brandText: '#BAE6FD',
  accentText: '#FFFFFF',
  brandSubtext: '#94A3B8',
  accent: '#0EA5E9',
  value: '#F8FAFC',
  background: '#121417',
  surface: '#1A1D22',
  card: '#1A1D22',
  mintCard: '#15352D',
  text: '#94A3B8',
  textStrong: '#F8FAFC',
  muted: '#94A3B8',
  mutedText: '#94A3B8',
  inactive: '#64748B',
  navBg: '#1A1D22',
  grid: '#282D35',
  border: '#282D35',
  buttonBorder: '#343B46',
  divider: '#282D35',
  link: '#38BDF8',
  buttonBg: '#0EA5E9',
  softSurface: '#172B3A',
  success: '#10B981',
  successBg: '#12352D',
  danger: '#F87171',
  dangerBg: '#3A2024',
  warning: '#FBBF24',
  warningBg: '#3A301A',
  neutralBg: '#222831',
  neutralText: '#94A3B8',
  neutralIndicator: '#0EA5E9',
  trackBg: '#343B46',
  switchTrack: '#475569',
  switchThumb: '#F8FAFC',
  badgeGreenBg: '#12352D',
  badgeGreenText: '#34D399',
  badgeInfoBg: '#172B3A',
  badgeInfoText: '#7DD3FC',
};

export const colors = lightColors;

export function getColors(dark) {
  return dark ? darkColors : lightColors;
}

/** @type {import('react').Context<{
 * dark: boolean,
 * themeMode: 'light'|'dark'|'system',
 * themeError: string,
 * setThemeMode: (mode: 'light'|'dark'|'system') => void
 * }>} */
export const ThemeContext = createContext({
  dark: false,
  themeMode: 'system',
  themeError: '',
  setThemeMode: (mode) => { void mode; },
});
export const useTheme = () => useContext(ThemeContext);

const THEME_STORAGE_KEY = 'aquasense.theme';
const THEME_MODES = ['light', 'dark', 'system'];

export function ThemeProvider({ children }) {
  const systemScheme = useColorScheme();
  const [themeMode, setThemeModeState] = useState('dark');
  const [themeError, setThemeError] = useState('');
  const userChoiceMade = useRef(false);

  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((saved) => {
        if (active && !userChoiceMade.current && THEME_MODES.includes(saved)) {
          setThemeModeState(saved);
        }
      })
      .catch(() => {
        if (active) {
          setThemeError('Saved appearance could not be loaded. Following the system setting.');
        }
      });
    return () => { active = false; };
  }, []);

  const setThemeMode = useCallback((mode) => {
    if (!THEME_MODES.includes(mode)) {
      throw new Error('Choose Light, Dark, or System Default appearance.');
    }
    userChoiceMade.current = true;
    setThemeModeState(mode);
    setThemeError('');
    void AsyncStorage.setItem(THEME_STORAGE_KEY, mode).catch(() => {
      setThemeError('Appearance could not be saved and may reset after restart.');
    });
  }, []);

  const dark = themeMode === 'dark' || (themeMode === 'system' && systemScheme === 'dark');
  const value = useMemo(
    () => ({ dark, themeMode, themeError, setThemeMode }),
    [dark, themeMode, themeError, setThemeMode],
  );
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const shadow = {
  shadowColor: '#000',
  shadowOffset: { width: 0, height: 0 },
  shadowOpacity: 0.045,
  shadowRadius: 8,
  elevation: 1,
};
