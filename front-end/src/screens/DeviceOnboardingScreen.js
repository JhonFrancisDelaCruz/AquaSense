import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  BackHandler,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import Card from '../components/Card';
import Button from '../components/Button';
import Icon from '../components/Icon';
import { useSafeTopInset } from '../components/Header';
import { getColors, useTheme } from '../constants/theme';
import { useAuth } from '../services/auth';
import { useDevice } from '../services/deviceContext';
import { normalizeDeviceId } from '../services/deviceScope';
import { parseDeviceQrClaimPayload } from '../services/deviceQr';
import {
  BLE_ADMIN_CHALLENGE,
  BLE_DEVICE_ID,
  connectDevice,
  disconnectDevice,
  formatBleError,
  getConnectedDeviceId,
  getConnectedDeviceName,
  isBleConnected,
  readBleCharacteristic,
  scanForAquaSenseDevices,
  sendDeviceClaimChallenge,
  verifyAuthenticatedBlePairing,
  verifyBleDeviceIdentity,
  waitForDeviceClaimVerification,
} from '../services/provisioning';
import {
  beginDeviceClaim,
  completeDeviceClaim,
  claimDeviceByQr,
  lookupProvisionedDevice,
} from '../services/deviceClaims';
import { supabase } from '../services/supabase';
import { connectToAquaSenseWifi, disconnectAquaSenseWifi } from '../services/esp32Wifi';

const PAIRING_TTL_MS = 120000;

function getCurrentTimestamp() {
  return Date.now();
}

export default function DeviceOnboardingScreen({ onBack, onSelected }) {
  const { dark } = useTheme();
  const palette = getColors(dark);
  const topInset = useSafeTopInset();
  const { user, session, isOffline, signOut } = useAuth();
  const {
    devices,
    activeDeviceId,
    loading: devicesLoading,
    error: devicesError,
    loadDevices,
    selectDevice,
  } = useDevice();
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();
  const [stage, setStage] = useState('choose');
  const [nearbyDevices, setNearbyDevices] = useState([]);
  const [selectedBleDevice, setSelectedBleDevice] = useState(null);
  const [deviceId, setDeviceId] = useState('');
  const [deviceName, setDeviceName] = useState('');
  const [expectedDeviceId, setExpectedDeviceId] = useState('');
  const [cameraScanHandled, setCameraScanHandled] = useState(false);
  const [registered, setRegistered] = useState(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [claimWarning, setClaimWarning] = useState('');
  const [pairingExpiresAt, setPairingExpiresAt] = useState(0);
  const [secondsRemaining, setSecondsRemaining] = useState(0);
  const cancelledRef = useRef(false);
  const operationLockRef = useRef(false);
  const currentUserIdRef = useRef(user?.id || '');
  const handedOffRef = useRef(false);
  const pairingExpiresAtRef = useRef(0);

  useEffect(() => {
    const previousUserId = currentUserIdRef.current;
    const nextUserId = user?.id || '';
    currentUserIdRef.current = nextUserId;
    if (previousUserId && previousUserId !== nextUserId) {
      cancelledRef.current = true;
      void disconnectDevice();
    }
  }, [user?.id]);

  useEffect(() => {
    if (stage !== 'pair' || !pairingExpiresAt) return undefined;
    const updateCountdown = () => {
      const remaining = Math.max(0, Math.ceil((pairingExpiresAt - getCurrentTimestamp()) / 1000));
      setSecondsRemaining(remaining);
    };
    updateCountdown();
    const interval = setInterval(updateCountdown, 1000);
    return () => clearInterval(interval);
  }, [stage, pairingExpiresAt]);

  useEffect(() => () => {
    cancelledRef.current = true;
  }, []);

  const isEmailVerified = Boolean(user?.email_confirmed_at || user?.confirmed_at);

  const setPairingDeadline = (expiresAt) => {
    pairingExpiresAtRef.current = expiresAt;
    setPairingExpiresAt(expiresAt);
    setSecondsRemaining(Math.max(0, Math.ceil((expiresAt - getCurrentTimestamp()) / 1000)));
  };

  const formatCountdown = (seconds) => {
    const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
    const remaining = (seconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remaining}`;
  };

  const verifyCurrentAccount = async (expectedUserId) => {
    if (!supabase) throw new Error('Supabase is not configured for device registration.');
    const { data, error: sessionError } = await supabase.auth.getSession();
    if (sessionError) throw sessionError;
    const sessionUser = data.session?.user;
    if (!sessionUser?.id || sessionUser.id !== expectedUserId ||
        currentUserIdRef.current !== expectedUserId) {
      throw new Error('The signed-in account changed during device registration. Sign in again and retry.');
    }
    if (!sessionUser.email_confirmed_at) {
      throw new Error('Verify your email before claiming an AquaSense device.');
    }
  };

  const scanDevices = async (autoConnect = false) => {
    if (operationLockRef.current) return;
    if (isOffline || !session?.access_token) {
      setError('Connect to the internet before registering a device.');
      return;
    }
    operationLockRef.current = true;
    cancelledRef.current = false;
    setBusy(true);
    setError('');
    setStage('scan');
    setStatus('Requesting Bluetooth permission and scanning for nearby AquaSense devices…');
    setNearbyDevices([]);
    try {
      if (isBleConnected()) await disconnectDevice();
      const found = await scanForAquaSenseDevices(() => cancelledRef.current);
      setNearbyDevices(found);
      setStatus(found.length === 1
        ? autoConnect
          ? 'AquaSense device discovered. Connecting automatically…'
          : 'Select the discovered AquaSense device to continue.'
        : `${found.length} AquaSense devices found. Select the device you want to register.`);
      setStage('scan');
      if (autoConnect && found.length === 1) {
        operationLockRef.current = false;
        setBusy(false);
        await connectAndPair(found[0]);
      }
    } catch (scanError) {
      setStatus('');
      setError(formatBleError(scanError, 'Could not discover nearby AquaSense devices.'));
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  };

  const handleDeviceQr = async ({ data }) => {
    if (cameraScanHandled || busy || operationLockRef.current) return;
    setCameraScanHandled(true);
    setError('');
    setClaimWarning('');
    setRegistered(null);

    let claimResult = null;
    try {
      const claimPayload = parseDeviceQrClaimPayload(data);
      setExpectedDeviceId(claimPayload.deviceId);
      setDeviceId(claimPayload.deviceId);
      setDeviceName('AquaSense Device');
      setStage('qr');
      setStatus('Validating device and QR claim credential…');
      if (isOffline || !session?.access_token) {
        throw new Error('Connect to the internet and sign in before registering a device.');
      }
      operationLockRef.current = true;
      setBusy(true);

      const currentAssignments = await loadDevices({
        assignmentDeviceId: claimPayload.deviceId,
        requireFresh: true,
      });
      const alreadyAssignedDevice = currentAssignments.find(
        (assigned) => normalizeDeviceId(assigned.id) === claimPayload.deviceId,
      );
      if (alreadyAssignedDevice) {
        setRegistered({
          deviceId: claimPayload.deviceId,
          deviceName: alreadyAssignedDevice.device_name || 'AquaSense Device',
          alreadyRegistered: true,
        });
        setStatus('This AquaSense device is already registered to your account.');
        setStage('complete');
        handedOffRef.current = true;
        onSelected?.(alreadyAssignedDevice);
        return;
      }

      setStatus('Connecting directly to the ESP32 Wi-Fi network…');
      let physicalDevice;
      try {
        physicalDevice = await connectToAquaSenseWifi();
        if (normalizeDeviceId(physicalDevice?.device_id) !== claimPayload.deviceId) {
          throw new Error('The connected ESP32 does not match the device ID in this QR label.');
        }
        setStatus('ESP32 identity verified over direct Wi-Fi. Completing secure Owner registration…');
      } finally {
        await disconnectAquaSenseWifi();
      }

      setStatus('Registering device ownership with AquaSense…');
      claimResult = await claimDeviceByQr(
        claimPayload.deviceId,
        claimPayload.claimToken,
        'AquaSense Device',
      );

      setRegistered({
        deviceId: claimResult.deviceId,
        deviceName: claimResult.deviceName,
        alreadyRegistered: false,
      });
      setStatus('Registration successful. Refreshing your device…');
      setStage('complete');

      const assignedDevices = await loadDevices({
        assignmentDeviceId: claimResult.deviceId,
        requireFresh: true,
      });
      const assignedDevice = assignedDevices.find(
        (assigned) => normalizeDeviceId(assigned.id) === claimResult.deviceId,
      );
      if (!assignedDevice) {
        throw new Error('Registration succeeded, but the assigned device could not be refreshed.');
      }
      handedOffRef.current = true;
      setStatus('AquaSense device successfully registered to your account.');
      onSelected?.(assignedDevice);
    } catch (claimError) {
      setStatus('');
      setError(claimError?.message || 'QR device registration failed.');
      setStage(claimResult ? 'complete' : 'qr');
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  };

  const openCameraSettings = async () => {
    try {
      await Linking.openSettings();
    } catch (settingsError) {
      setError(settingsError?.message || 'Camera settings could not be opened.');
    }
  };

  const authenticateAndClaim = async (verifiedDeviceId, expectedUserId, registrationName) => {
    const pairingDeadline = pairingExpiresAtRef.current;
    setStage('pair');
    setStatus('Read the temporary Bluetooth passkey from the ESP32 OLED and enter it only in the phone’s secure pairing prompt.');
    await new Promise((resolve) => setTimeout(resolve, 50));
    await verifyAuthenticatedBlePairing(Math.max(0, pairingDeadline - getCurrentTimestamp()));
    if (cancelledRef.current) throw new Error('Pairing was cancelled.');
    if (getCurrentTimestamp() >= pairingDeadline) {
      throw new Error('The Bluetooth passkey expired. Reconnect and retry secure pairing.');
    }

    await verifyCurrentAccount(expectedUserId);
    setStatus('Bluetooth pairing verified. Asking the ESP32 to confirm its registered identity…');
    const bleSessionChallenge = await readBleCharacteristic(BLE_ADMIN_CHALLENGE);
    const challenge = await beginDeviceClaim(verifiedDeviceId, bleSessionChallenge);
    const deadline = Math.min(pairingDeadline, challenge.expiresAt);
    const remainingMs = deadline - getCurrentTimestamp();
    if (remainingMs <= 0) throw new Error('The one-time registration challenge expired. Reconnect and retry.');

    setPairingDeadline(deadline);
    await sendDeviceClaimChallenge(
      challenge.claimId,
      challenge.challenge,
      bleSessionChallenge,
    );
    setStatus('Waiting for the ESP32 to verify the one-time challenge securely…');
    await waitForDeviceClaimVerification(challenge.claimId, {
      isCancelled: () => cancelledRef.current,
      timeoutMs: remainingMs,
    });
    await verifyCurrentAccount(expectedUserId);

    const claimResult = await completeDeviceClaim(
      verifiedDeviceId,
      challenge.claimId,
      registrationName || deviceName || selectedBleDevice?.name || 'AquaSense Device',
    );
    setRegistered({
      deviceId: claimResult.deviceId,
      deviceName: claimResult.deviceName,
      alreadyRegistered: false,
    });
    setStage('complete');
    setStatus('AquaSense device successfully registered to your account.');
    setError('');

    try {
      const assignedDevices = await loadDevices();
      const assignedDevice = assignedDevices.find(
        (assigned) => normalizeDeviceId(assigned.id) === claimResult.deviceId,
      );
      if (!assignedDevice) {
        throw new Error('The server confirmed registration, but the device list could not be refreshed.');
      }
    } catch (refreshError) {
      setClaimWarning(
        `Registration succeeded, but the device list could not be refreshed: ${refreshError?.message || 'refresh error'}`,
      );
    }
  };

  const connectAndPair = async (bleDevice) => {
    if (operationLockRef.current) return;
    if (isOffline || !session?.access_token) {
      setError('Connect to the internet before registering a device.');
      return;
    }
    operationLockRef.current = true;
    cancelledRef.current = false;
    setBusy(true);
    setError('');
    setClaimWarning('');
    setRegistered(null);
    setSelectedBleDevice(bleDevice);
    setStatus(`Connecting securely to ${bleDevice.name || 'AquaSense device'}…`);
    try {
      const activeBleId = getConnectedDeviceId();
      if (activeBleId && activeBleId !== bleDevice.id) await disconnectDevice();
      await connectDevice(() => cancelledRef.current, bleDevice.id);
      if (cancelledRef.current) throw new Error('Connection was cancelled.');

      const verifiedDeviceId = expectedDeviceId
        ? await verifyBleDeviceIdentity(expectedDeviceId)
        : normalizeDeviceId(await readBleCharacteristic(BLE_DEVICE_ID));
      if (!verifiedDeviceId) throw new Error('The ESP32 returned an invalid device identity.');
      if (expectedDeviceId && verifiedDeviceId !== expectedDeviceId) {
        throw new Error('The connected ESP32 does not match the selected Device ID.');
      }
      setDeviceId(verifiedDeviceId);
      const registrationName = bleDevice.name || getConnectedDeviceName() || 'AquaSense Device';
      setDeviceName(registrationName);

      const inventory = await lookupProvisionedDevice(verifiedDeviceId);
      if (!inventory.active) {
        throw new Error('This AquaSense device is inactive.');
      }
      if (inventory.ownedByCurrentUser) {
        setRegistered({
          deviceId: verifiedDeviceId,
          deviceName: inventory.deviceName || registrationName,
          alreadyRegistered: true,
        });
        setStage('complete');
        setStatus('This device is already registered to your account.');
        return;
      }
      if (inventory.owned) {
        throw new Error('This device is already owned by another account.');
      }

      const ownedDevice = devices.find(
        (assigned) => normalizeDeviceId(assigned.id) === verifiedDeviceId,
      );
      if (ownedDevice) {
        setRegistered({
          deviceId: verifiedDeviceId,
          deviceName: ownedDevice.device_name || bleDevice.name || 'AquaSense Device',
          alreadyRegistered: true,
        });
        setStage('complete');
        setStatus('This device is already registered to your account.');
        return;
      }

      if (!user?.id) throw new Error('Sign in before registering an AquaSense device.');
      if (!isEmailVerified) throw new Error('Verify your email before claiming an AquaSense device.');
      setPairingDeadline(getCurrentTimestamp() + PAIRING_TTL_MS);
      await authenticateAndClaim(verifiedDeviceId, user.id, registrationName);
    } catch (pairingError) {
      setStatus('');
      setError(formatBleError(pairingError, 'The AquaSense device could not be paired.'));
      if (isBleConnected()) {
        try {
          await disconnectDevice();
        } catch {
          setError(`${formatBleError(pairingError, 'The AquaSense device could not be paired.')} Bluetooth could not be disconnected.`);
        }
      }
      if (stage === 'pair' || pairingExpiresAtRef.current) setPairingDeadline(getCurrentTimestamp());
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  };

  const retrySecurePairing = async () => {
    if (!selectedBleDevice || operationLockRef.current) return;
    operationLockRef.current = true;
    cancelledRef.current = false;
    setBusy(true);
    setError('');
    setStatus('Reconnecting to restart secure Bluetooth pairing…');
    try {
      if (isBleConnected()) await disconnectDevice();
      await connectDevice(() => cancelledRef.current, selectedBleDevice.id);
      const verifiedDeviceId = await verifyBleDeviceIdentity(deviceId);
      if (verifiedDeviceId !== deviceId ||
          (expectedDeviceId && verifiedDeviceId !== expectedDeviceId)) {
        throw new Error('The connected device identity changed. Verify the device label again.');
      }
      setPairingDeadline(getCurrentTimestamp() + PAIRING_TTL_MS);
      if (!user?.id) throw new Error('Sign in before registering an AquaSense device.');
      await authenticateAndClaim(
        verifiedDeviceId,
        user.id,
        deviceName || selectedBleDevice.name || 'AquaSense Device',
      );
    } catch (pairingError) {
      setStatus('');
      setError(formatBleError(pairingError, 'Secure Bluetooth pairing could not be restarted.'));
      if (isBleConnected()) await disconnectDevice().catch(() => {});
      setPairingDeadline(getCurrentTimestamp());
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  };

  const continueToMonitoring = async () => {
    if (!registered || operationLockRef.current) return;
    operationLockRef.current = true;
    setBusy(true);
    setError('');
    try {
      let assignedDevices = devices;
      let selectedDevice = assignedDevices.find(
        (assigned) => normalizeDeviceId(assigned.id) === registered.deviceId,
      );
      if (!selectedDevice) {
        assignedDevices = await loadDevices();
        selectedDevice = assignedDevices.find(
          (assigned) => normalizeDeviceId(assigned.id) === registered.deviceId,
        );
      }
      if (!selectedDevice) {
        throw new Error(devicesError || 'The registered device is not available in your Owner account yet.');
      }
      const selected = await selectDevice(selectedDevice.id);
      if (!selected) throw new Error('Device selection was interrupted. Try again.');
      handedOffRef.current = true;
      onSelected?.(selected);
    } catch (selectionError) {
      setError(selectionError?.message || 'The registered device could not be opened.');
    } finally {
      operationLockRef.current = false;
      setBusy(false);
    }
  };

  const handleBack = useCallback(async () => {
    cancelledRef.current = true;
    if (isBleConnected() && !handedOffRef.current) {
      await disconnectDevice().catch(() => {});
    }
    onBack?.();
  }, [onBack]);

  const displayStage = stage;

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void handleBack();
      return true;
    });
    return () => subscription.remove();
  }, [handleBack]);

  if (!user) {
    return (
      <View style={[styles.screen, { backgroundColor: palette.surface }]}>
        <View style={[styles.content, { paddingTop: topInset + 8 }]}>
          <Card style={styles.pad}>
            <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Sign in to register a device</Text>
            <Text style={[styles.note, { color: palette.mutedText }]}>
              Device registration requires an authenticated, verified AquaSense Owner account.
            </Text>
            <Button title="Back to Login" onPress={() => { void handleBack(); }} style={styles.primaryAction} />
          </Card>
        </View>
      </View>
    );
  }

  return (
    <ScrollView
      style={[styles.screen, { backgroundColor: palette.surface }]}
      contentContainerStyle={[styles.content, { paddingTop: topInset + 8 }]}
      keyboardShouldPersistTaps="handled"
    >
      <Pressable
        onPress={() => { void handleBack(); }}
        accessibilityRole="button"
        accessibilityLabel="Back"
        style={[styles.back, { backgroundColor: palette.card, borderColor: palette.border }]}
      >
        <Icon name="arrowLeft" size={20} color={palette.textStrong} />
      </Pressable>
      <Text style={[styles.title, { color: palette.textStrong }]}>Register Device</Text>
      <Text style={[styles.subtitle, { color: palette.mutedText }]}>
        Scan the secure device QR label, then verify the ESP32 directly over its own Wi-Fi network. No router or Bluetooth is required.
      </Text>

      {(isOffline || !session?.access_token) && devices.length === 0 ? (
        <Card style={styles.pad}>
          <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Internet required to register</Text>
          <Text style={[styles.note, { color: palette.mutedText }]}>
            Offline monitoring remains available for a previously verified device. Connect to the internet to verify your account and securely register a device.
          </Text>
        </Card>
      ) : !isEmailVerified ? (
        <Card style={styles.pad}>
          <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Verify your email first</Text>
          <Text style={[styles.note, { color: palette.mutedText }]}>
            AquaSense requires a verified account before it can register device ownership. Check your email, then sign in again.
          </Text>
          <Button
            title="Sign out"
            variant="ghost"
            onPress={() => { void signOut().catch((signOutError) => setError(signOutError?.message || 'Sign out failed.')); }}
          />
        </Card>
      ) : (
        <>
          {devices.length > 0 && displayStage === 'choose' ? (
            <Card style={styles.pad}>
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Your registered devices</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>
                Select a device already owned by your account.
              </Text>
              {devices.map((registeredDevice) => (
                <View key={registeredDevice.id} style={[styles.deviceRow, { borderTopColor: palette.divider }]}>
                  <View style={styles.deviceCopy}>
                    <Text style={[styles.deviceName, { color: palette.textStrong }]}>
                      {registeredDevice.device_name || 'AquaSense Device'}
                    </Text>
                    <Text selectable style={[styles.deviceId, { color: palette.mutedText }]}>
                      {registeredDevice.id}
                    </Text>
                    {activeDeviceId === registeredDevice.id ? (
                      <Text style={[styles.currentDevice, { color: palette.success }]}>Currently selected</Text>
                    ) : null}
                  </View>
                  <Button
                    title="Open"
                    height={40}
                    disabled={busy || devicesLoading}
                    onPress={() => {
                      void selectDevice(registeredDevice.id)
                        .then((selected) => selected && onSelected?.(selected))
                        .catch((selectionError) => setError(selectionError?.message || 'Device selection failed.'));
                    }}
                  />
                </View>
              ))}
            </Card>
          ) : null}

          {displayStage === 'choose' && !isOffline && session?.access_token ? (
            <Card style={styles.pad}>
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Choose a registration method</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>
                Scan the secure QR label supplied with your AquaSense device. The app verifies the physical ESP32 over its direct Wi-Fi access point.
              </Text>
              <Button
                title="Scan QR Code"
                onPress={() => {
                  setExpectedDeviceId('');
                  setCameraScanHandled(false);
                  setStage('qr');
                  setError('');
                }}
                style={styles.primaryAction}
              />
            </Card>
          ) : null}

          {displayStage === 'qr' ? (
            <Card style={styles.pad}>
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Scan QR Code</Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>
                The QR code contains a one-time claim credential. AquaSense first connects directly to the ESP32 access point and verifies its device ID, then Supabase assigns ownership. No router or Bluetooth is needed.
              </Text>
              {cameraPermission?.granted ? (
                <View style={[styles.cameraFrame, { borderColor: palette.border }]}>
                  <CameraView
                    style={styles.camera}
                    facing="back"
                    barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
                    onBarcodeScanned={cameraScanHandled || busy ? undefined : handleDeviceQr}
                  />
                </View>
              ) : (
                <>
                  <Text style={[styles.note, { color: palette.mutedText }]}>
                    {cameraPermission?.canAskAgain === false
                      ? 'Camera access is disabled. Enable it in Android Settings to scan the label.'
                      : 'Allow camera access to scan the device label.'}
                  </Text>
                  <Button
                    title={cameraPermission?.canAskAgain === false ? 'Open Camera Settings' : 'Allow Camera'}
                    onPress={() => {
                      if (cameraPermission?.canAskAgain === false) {
                        void openCameraSettings();
                      } else {
                        void requestCameraPermission().then((result) => {
                          if (!result.granted) setError('Camera permission is required to scan the device label.');
                        }).catch((permissionError) => {
                          setError(permissionError?.message || 'Camera permission could not be requested.');
                        });
                      }
                    }}
                    style={styles.primaryAction}
                  />
                </>
              )}
              {cameraScanHandled ? (
                <Button
                  title="Scan QR Again"
                  icon="refresh"
                  variant="ghost"
                  onPress={() => {
                    setCameraScanHandled(false);
                    setError('');
                  }}
                  style={styles.primaryAction}
                />
              ) : null}
              <Button
                title="Choose another registration method"
                variant="ghost"
                onPress={() => setStage('choose')}
                style={styles.primaryAction}
              />
            </Card>
          ) : null}

          {displayStage === 'scan' ? (
            <Card style={styles.pad}>
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>
                {expectedDeviceId ? 'Discover the labeled ESP32' : 'Discover an AquaSense ESP32'}
              </Text>
              <Text style={[styles.note, { color: palette.mutedText }]}>
                {expectedDeviceId
                  ? 'Turn on the device matching this QR label and allow Bluetooth access.'
                  : 'Choose the physical ESP32 to register. Its public identity will be read and verified over Bluetooth.'} Discovery alone does not grant ownership.
              </Text>
              {expectedDeviceId ? (
                <Text selectable style={[styles.deviceId, { color: palette.mutedText, marginTop: 8 }]}>
                  Device ID: {expectedDeviceId}
                </Text>
              ) : null}
              {devicesLoading ? (
                <Text style={[styles.note, { color: palette.mutedText }]}>Loading your existing registrations…</Text>
              ) : null}
              {devicesError ? <Text style={[styles.errorText, { color: palette.danger }]}>{devicesError}</Text> : null}
              <Button
                title={busy ? 'Scanning…' : 'Find Nearby Devices'}
                icon="bluetooth"
                disabled={busy || devicesLoading}
                onPress={() => { void scanDevices(true); }}
                style={styles.primaryAction}
              />
              <Button
                title={expectedDeviceId ? 'Scan a different QR label' : 'Choose another registration method'}
                variant="ghost"
                disabled={busy}
                onPress={() => {
                  setExpectedDeviceId('');
                  setCameraScanHandled(false);
                  setNearbyDevices([]);
                  setStatus('');
                  setError('');
                  setStage(expectedDeviceId ? 'qr' : 'choose');
                }}
                style={styles.primaryAction}
              />
              {status ? <Text style={[styles.note, { color: palette.mutedText }]}>{status}</Text> : null}
              {nearbyDevices.map((bleDevice) => (
                <Pressable
                  key={bleDevice.id}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => { void connectAndPair(bleDevice); }}
                  style={[styles.nearbyDevice, { borderColor: palette.border, backgroundColor: palette.card }]}
                >
                  <View style={styles.deviceCopy}>
                    <Text style={[styles.deviceName, { color: palette.textStrong }]}>{bleDevice.name}</Text>
                    <Text selectable style={[styles.deviceId, { color: palette.mutedText }]}>{bleDevice.id}</Text>
                  </View>
                  <Icon name="chevronRight" size={20} color={palette.mutedText} />
                </Pressable>
              ))}
            </Card>
          ) : null}

          {displayStage === 'pair' ? (
            <Card style={styles.pad}>
              <Text style={[styles.sectionTitle, { color: palette.textStrong }]}>Verify the physical device</Text>
              <Text style={[styles.deviceName, { color: palette.textStrong, marginTop: 10 }]}>
                {selectedBleDevice?.name || getConnectedDeviceName() || 'AquaSense Device'}
              </Text>
              <Text selectable style={[styles.deviceId, { color: palette.mutedText }]}>{deviceId}</Text>
              <View style={[styles.instructions, { backgroundColor: palette.surface, borderColor: palette.border }]}>
                <Icon name="lock" size={20} color={palette.accent} />
                <Text style={[styles.note, { color: palette.textStrong, flex: 1 }]}>
                  Read the temporary six-digit passkey on the ESP32 OLED and enter it only in your phone’s secure Bluetooth pairing prompt. The app never generates or asks you to type the passkey here.
                </Text>
              </View>
              <Text style={[styles.countdownLabel, { color: palette.mutedText }]}>BLE PASSKEY EXPIRES IN</Text>
              <Text style={[styles.countdown, { color: secondsRemaining ? palette.accent : palette.danger }]}>
                {formatCountdown(secondsRemaining)}
              </Text>
              {busy ? (
                <View style={styles.progress}>
                  <ActivityIndicator color={palette.link} />
                  <Text style={[styles.note, { color: palette.mutedText, flex: 1 }]}>{status || 'Verifying secure Bluetooth pairing…'}</Text>
                </View>
              ) : null}
              <TextInput
                value={deviceName}
                onChangeText={setDeviceName}
                placeholder="Device name"
                placeholderTextColor={palette.mutedText}
                maxLength={80}
                editable={!busy}
                style={[styles.input, { color: palette.textStrong, borderColor: palette.border, backgroundColor: palette.card }]}
                accessibilityLabel="Device name"
              />
              {!busy && (!secondsRemaining || error) ? (
                <Button
                  title="Retry Secure Pairing"
                  icon="refresh"
                  variant="ghost"
                  onPress={() => { void retrySecurePairing(); }}
                  style={styles.primaryAction}
                />
              ) : null}
            </Card>
          ) : null}

          {displayStage === 'complete' && registered ? (
            <Card style={styles.pad}>
              <View style={[styles.completeIcon, { backgroundColor: dark ? palette.neutralBg : 'rgba(0,0,0,0.04)' }]}>
                <Icon name="checkCircle" size={28} color={palette.success} />
              </View>
              <Text style={[styles.sectionTitle, { color: palette.textStrong, textAlign: 'center' }]}>
                {registered.alreadyRegistered ? 'Device already registered' : 'Device successfully registered'}
              </Text>
              <Text style={[styles.note, { color: palette.mutedText, textAlign: 'center', marginTop: 8 }]}>
                {registered.deviceName}
              </Text>
              <Text selectable style={[styles.deviceId, { color: palette.mutedText, textAlign: 'center' }]}>
                {registered.deviceId}
              </Text>
              {claimWarning ? <Text style={[styles.errorText, { color: palette.danger }]}>{claimWarning}</Text> : null}
              <Button
                title={busy ? 'Opening device…' : 'Continue to Monitoring'}
                disabled={busy || devicesLoading}
                onPress={() => { void continueToMonitoring(); }}
                style={styles.primaryAction}
              />
            </Card>
          ) : null}
        </>
      )}

      {status && displayStage !== 'scan' && displayStage !== 'pair' ? (
        <Text style={[styles.note, { color: palette.success, marginTop: 10 }]}>{status}</Text>
      ) : null}
      {error ? <Text accessibilityRole="alert" style={[styles.errorText, { color: palette.danger }]}>{error}</Text> : null}
      <Button title="Back" variant="ghost" onPress={() => { void handleBack(); }} style={styles.backAction} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { paddingHorizontal: 18, paddingBottom: 36, gap: 12 },
  back: { width: 44, height: 44, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 27, fontWeight: '700', marginTop: 4 },
  subtitle: { fontSize: 14, lineHeight: 20, marginBottom: 4 },
  pad: { padding: 18 },
  sectionTitle: { fontSize: 17, lineHeight: 23, fontWeight: '700' },
  note: { fontSize: 13, lineHeight: 19, marginTop: 8 },
  errorText: { fontSize: 13, lineHeight: 19, marginTop: 10 },
  deviceRow: { borderTopWidth: 1, paddingTop: 12, marginTop: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  deviceCopy: { flex: 1, minWidth: 0 },
  deviceName: { fontSize: 15, fontWeight: '600' },
  deviceId: { fontSize: 11, lineHeight: 16, marginTop: 3 },
  currentDevice: { fontSize: 11, fontWeight: '600', marginTop: 4 },
  primaryAction: { marginTop: 14 },
  cameraFrame: { height: 280, borderWidth: 1, borderRadius: 14, overflow: 'hidden', marginTop: 14 },
  camera: { flex: 1 },
  nearbyDevice: { minHeight: 66, borderWidth: 1, borderRadius: 14, paddingHorizontal: 13, paddingVertical: 10, marginTop: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  instructions: { borderWidth: 1, borderRadius: 14, padding: 13, marginTop: 15, flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  countdownLabel: { fontSize: 10, fontWeight: '700', letterSpacing: 1.1, textAlign: 'center', marginTop: 18 },
  countdown: { fontSize: 30, lineHeight: 38, fontWeight: '700', textAlign: 'center', marginTop: 2 },
  progress: { flexDirection: 'row', gap: 11, alignItems: 'center', marginTop: 12 },
  input: { height: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 13, marginTop: 16, fontSize: 15 },
  completeIcon: { alignSelf: 'center', width: 54, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  backAction: { marginTop: 8 },
});
