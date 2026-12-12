import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import * as Network from 'expo-network';
import { supabase } from './supabase';
import {
  clearOfflineAccess,
  getOfflineIdentity,
  normalizeOfflineIdentity,
  saveOfflineIdentity,
} from './offlineAccess';
import { isNetworkFetchError } from './networkErrors';
import { normalizeEmail, normalizeProfileInput, validatePassword } from './profileValidation';

/**
 * @typedef {Object} AuthContextValue
 * @property {import('@supabase/supabase-js').Session|null} session
 * @property {import('@supabase/supabase-js').User|null} user
 * @property {boolean} isOffline
 * @property {boolean} loading
 * @property {boolean} passwordRecovery
 * @property {string} authError
 * @property {(error: string) => void} setAuthError
 * @property {(email: string, password: string, fullName: string) => Promise<import('@supabase/supabase-js').AuthResponse>} signUp
 * @property {(email: string, password: string) => Promise<import('@supabase/supabase-js').AuthResponse>} signIn
 * @property {(email: string) => Promise<void>} resetPassword
 * @property {(email: string, token: string) => Promise<void>} verifyRecoveryCode
 * @property {(password: string) => Promise<void>} updatePassword
 * @property {() => Promise<void>} signOut
 */

/** @type {import('react').Context<AuthContextValue|null>} */
const AuthContext = createContext(null);

function getErrorMessage(error) {
  return error?.message || 'Authentication could not be completed.';
}

function isInvalidAuthSession(error) {
  const status = Number(error?.status || error?.context?.status || 0);
  const code = String(error?.code || '').toLowerCase();
  const message = String(error?.message || '').toLowerCase();
  return status === 401 ||
    /invalid[_ ]grant|invalid[_ ]refresh[_ ]token|refresh[_ ]token[_ ]not[_ ]found|session[_ ]not[_ ]found/.test(`${code} ${message}`);
}

function createLegacyProfileUsername() {
  const suffix = Array.from(
    { length: 10 },
    () => Math.floor(Math.random() * 36).toString(36),
  ).join('');
  return `aq_${Date.now().toString(36)}_${suffix}`;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [offlineIdentity, setOfflineIdentityState] = useState(null);
  const [networkAvailable, setNetworkAvailable] = useState(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [passwordRecovery, setPasswordRecovery] = useState(false);
  const [authError, setAuthError] = useState('');
  const pendingSignInRef = useRef(false);
  const explicitSignOutRef = useRef(false);
  const restoreCompleteRef = useRef(false);
  const sessionRef = useRef(null);
  const offlineIdentityRef = useRef(null);
  const networkAvailableRef = useRef(null);
  const storageQueueRef = useRef(Promise.resolve());

  const setOfflineIdentity = useCallback((identity) => {
    offlineIdentityRef.current = identity;
    setOfflineIdentityState(identity);
  }, []);

  const enqueueStorageOperation = useCallback((operation) => {
    const next = storageQueueRef.current.catch(() => {}).then(operation);
    storageQueueRef.current = next;
    return next;
  }, []);

  const persistSessionIdentity = useCallback((nextSession) => {
    const identity = normalizeOfflineIdentity(nextSession?.user);
    if (!identity) return;
    const previousUserId = offlineIdentityRef.current?.id;
    setOfflineIdentity(identity);
    void enqueueStorageOperation(async () => {
      if (previousUserId && previousUserId.toLowerCase() !== identity.id) {
        await clearOfflineAccess();
      }
      await saveOfflineIdentity(nextSession.user);
    })
      .catch((error) => setAuthError(`Secure offline account storage failed: ${getErrorMessage(error)}`));
  }, [enqueueStorageOperation, setOfflineIdentity]);

  useEffect(() => {
    let active = true;
    const onNetworkState = (state) => {
      const available = state.isConnected !== false && state.isInternetReachable !== false;
      networkAvailableRef.current = available;
      setNetworkAvailable(available);
    };
    const networkSubscription = Network.addNetworkStateListener(onNetworkState);

    const restoreSession = async () => {
      let online = true;
      let cachedIdentity = null;
      try {
        const networkState = await Network.getNetworkStateAsync();
        online = networkState.isConnected !== false && networkState.isInternetReachable !== false;
        networkAvailableRef.current = online;
        if (active) setNetworkAvailable(online);
      } catch (error) {
        if (active) setAuthError(`Network status could not be read: ${getErrorMessage(error)}`);
      }

      try {
        cachedIdentity = await getOfflineIdentity();
        if (active) setOfflineIdentity(cachedIdentity);
      } catch (error) {
        if (active) setAuthError(getErrorMessage(error));
      }

      if (!supabase) {
        if (active) setLoading(false);
        return;
      }

      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) throw error;
        if (!active) return;
        if (data.session) {
          sessionRef.current = data.session;
          setSession(data.session);
          persistSessionIdentity(data.session);
        } else if (online) {
          sessionRef.current = null;
          setSession(null);
          if (cachedIdentity) {
            await enqueueStorageOperation(() => clearOfflineAccess());
            if (active) setOfflineIdentity(null);
          }
        } else {
          sessionRef.current = null;
          setSession(null);
          setOfflineIdentity(cachedIdentity);
        }
      } catch (error) {
        if (!active) return;
        if (!online || isNetworkFetchError(error)) {
          networkAvailableRef.current = false;
          setNetworkAvailable(false);
          sessionRef.current = null;
          setSession(null);
          setOfflineIdentity(cachedIdentity);
        } else if (isInvalidAuthSession(error)) {
          sessionRef.current = null;
          setSession(null);
          setOfflineIdentity(null);
          await enqueueStorageOperation(() => clearOfflineAccess());
          setAuthError('Your saved session is no longer valid. Sign in again.');
        } else {
          setAuthError(getErrorMessage(error));
        }
      } finally {
        if (active) {
          restoreCompleteRef.current = true;
          setLoading(false);
        }
      }
    };
    void restoreSession();

    const { data: { subscription } } = supabase
      ? supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (event === 'PASSWORD_RECOVERY') setPasswordRecovery(true);
      if (event === 'SIGNED_OUT') setPasswordRecovery(false);
      if (pendingSignInRef.current && event !== 'SIGNED_OUT') return;
      sessionRef.current = nextSession;
      setSession(nextSession);
      if (nextSession) {
        persistSessionIdentity(nextSession);
      } else if (event === 'SIGNED_OUT' && !explicitSignOutRef.current &&
          networkAvailableRef.current !== false) {
        setOfflineIdentity(null);
        void enqueueStorageOperation(() => clearOfflineAccess())
          .catch((error) => setAuthError(`Secure offline access could not be cleared: ${getErrorMessage(error)}`));
      }
      if (!nextSession) setPasswordRecovery(false);
      if (restoreCompleteRef.current) setLoading(false);
      if (nextSession) setAuthError('');
    })
      : { data: { subscription: { unsubscribe() {} } } };

    const handleAuthUrl = async (url) => {
      if (!url || !active || !supabase) return;
      try {
        const parsed = new URL(url);
        const fragment = new URLSearchParams(parsed.hash.replace(/^#/, ''));
        const errorCode = parsed.searchParams.get('error_code') ||
          fragment.get('error_code');
        const errorDescription = parsed.searchParams.get('error_description') ||
          fragment.get('error_description');
        if (errorCode || errorDescription) {
          setPasswordRecovery(false);
          setAuthError(
            /expired/i.test(errorDescription || '')
              ? 'This account verification link is expired. Request a new email.'
              : 'This account verification link is invalid or has already been used.',
          );
          return;
        }
        const code = parsed.searchParams.get('code');
        if (code) {
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) throw error;
          setAuthError('');
          return;
        }
        const accessToken = fragment.get('access_token');
        const refreshToken = fragment.get('refresh_token');
        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) throw error;
          setAuthError('');
        }
      } catch (error) {
        if (active) setAuthError(getErrorMessage(error));
      }
    };

    void Linking.getInitialURL().then(handleAuthUrl).catch((error) => {
      if (active) setAuthError(getErrorMessage(error));
    });
    const linkSubscription = Linking.addEventListener('url', ({ url }) => {
      void handleAuthUrl(url);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
      networkSubscription.remove();
      linkSubscription.remove();
    };
  }, [enqueueStorageOperation, persistSessionIdentity, setOfflineIdentity]);

  useEffect(() => {
    if (loading || networkAvailable !== true || session || !offlineIdentity || !supabase) return undefined;
    let active = true;
    const revalidate = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (error) {
          if (isNetworkFetchError(error)) {
            networkAvailableRef.current = false;
            setNetworkAvailable(false);
          } else if (isInvalidAuthSession(error)) {
            await enqueueStorageOperation(() => clearOfflineAccess());
            if (active) {
              setOfflineIdentity(null);
              setAuthError('Your saved session is no longer valid. Sign in again.');
            }
          } else if (active) {
            setAuthError(getErrorMessage(error));
          }
          return;
        }
        if (!active) return;
        if (data.session) {
          sessionRef.current = data.session;
          setSession(data.session);
          persistSessionIdentity(data.session);
        } else {
          await enqueueStorageOperation(() => clearOfflineAccess());
          if (active) setOfflineIdentity(null);
        }
      } catch (error) {
        if (!active) return;
        if (isNetworkFetchError(error)) {
          networkAvailableRef.current = false;
          setNetworkAvailable(false);
        } else {
          setAuthError(getErrorMessage(error));
        }
      }
    };
    void revalidate();
    return () => {
      active = false;
    };
  }, [
    enqueueStorageOperation,
    loading,
    networkAvailable,
    offlineIdentity,
    persistSessionIdentity,
    session,
    setOfflineIdentity,
  ]);

  const signIn = useCallback(async (email, password) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    setAuthError('');
    pendingSignInRef.current = true;
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizeEmail(email),
        password,
      });
      if (error) {
        setAuthError(getErrorMessage(error));
        throw error;
      }
      sessionRef.current = data.session;
      setSession(data.session);
      if (data.session) persistSessionIdentity(data.session);
      return data;
    } finally {
      pendingSignInRef.current = false;
    }
  }, [persistSessionIdentity]);

  const signUp = useCallback(async (email, password, fullName) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    setAuthError('');
    const normalizedEmail = normalizeEmail(email);
    const profile = normalizeProfileInput({ fullName });
    validatePassword(password);
    const { data, error } = await supabase.auth.signUp({
      email: normalizedEmail,
      password,
      options: {
        emailRedirectTo: Linking.createURL('auth/callback'),
        data: {
          full_name: profile.full_name,
          display_name: profile.full_name,
          // Keep the existing profile trigger compatible without collecting a username from the user.
          username: createLegacyProfileUsername(),
        },
      },
    });
    if (error) {
      setAuthError(getErrorMessage(error));
      throw error;
    }
    if (data.session) {
      sessionRef.current = data.session;
      setSession(data.session);
      persistSessionIdentity(data.session);
    }
    return data;
  }, [persistSessionIdentity]);

  const resetPassword = useCallback(async (email) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const normalizedEmail = normalizeEmail(email);
    const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
      redirectTo: 'aquasense://auth/callback',
    });
    if (error) throw error;
  }, []);

  const verifyRecoveryCode = useCallback(async (email, token) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    const normalizedEmail = normalizeEmail(email);
    const normalizedToken = typeof token === 'string' ? token.trim() : '';
    if (!/^\d{6}$/.test(normalizedToken)) {
      throw new Error('Enter the six-digit recovery code.');
    }
    setAuthError('');
    const { data, error } = await supabase.auth.verifyOtp({
      email: normalizedEmail,
      token: normalizedToken,
      type: 'recovery',
    });
    if (error) throw error;
    if (!data.session) throw new Error('The recovery code could not start a secure session.');
    sessionRef.current = data.session;
    setSession(data.session);
    persistSessionIdentity(data.session);
    setPasswordRecovery(true);
  }, [persistSessionIdentity]);

  const updatePassword = useCallback(async (password) => {
    if (!supabase) throw new Error('Supabase is not configured.');
    validatePassword(password);
    const { error } = await supabase.auth.updateUser({ password });
    if (error) throw error;
    await enqueueStorageOperation(() => clearOfflineAccess());
    const { error: signOutError } = await supabase.auth.signOut({ scope: 'local' });
    if (signOutError) throw signOutError;
    sessionRef.current = null;
    setSession(null);
    setOfflineIdentity(null);
    setPasswordRecovery(false);
  }, [enqueueStorageOperation, setOfflineIdentity]);

  const signOut = useCallback(async () => {
    if (!supabase) throw new Error('Supabase is not configured.');
    explicitSignOutRef.current = true;
    let storageError = null;
    let signOutError = null;
    try {
      await enqueueStorageOperation(() => clearOfflineAccess());
    } catch (error) {
      storageError = error;
    }
    try {
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      signOutError = error;
    } catch (error) {
      signOutError = error;
    } finally {
      explicitSignOutRef.current = false;
      sessionRef.current = null;
      setSession(null);
      setOfflineIdentity(null);
      setPasswordRecovery(false);
      setAuthError('');
    }
    if (storageError || signOutError) {
      const messages = [storageError, signOutError]
        .filter(Boolean)
        .map(getErrorMessage);
      const failure = new Error(messages.join(' '));
      setAuthError(`Sign out could not fully clear local access: ${failure.message}`);
      throw failure;
    }
  }, [enqueueStorageOperation, setOfflineIdentity]);

  const user = session?.user ?? offlineIdentity;
  // Do not force the user into Offline Mode just because Expo's network
  // reachability probe reports false. Keep Online as the default while a
  // valid Supabase session exists; Offline Mode is an explicit user choice.
  // A cached identity is used only when no authenticated session can be restored.
  const isOffline = Boolean(!session?.access_token && offlineIdentity);

  const value = useMemo(() => ({
    session,
    user,
    isOffline,
    loading,
    passwordRecovery,
    authError,
    setAuthError,
    signUp,
    signIn,
    resetPassword,
    verifyRecoveryCode,
    updatePassword,
    signOut,
  }), [
    session,
    user,
    isOffline,
    loading,
    passwordRecovery,
    authError,
    signUp,
    signIn,
    resetPassword,
    verifyRecoveryCode,
    updatePassword,
    signOut,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider.');
  return value;
}
