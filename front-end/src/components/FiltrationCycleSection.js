import React, { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Button from './Button';
import Card from './Card';
import { useThemedDialog } from './ThemedDialog';
import { getColors, useTheme } from '../constants/theme';
import { estimateAdcCycleRecommendation } from '../services/filtrationRecommendation';
import {
  getFiltrationCycles,
  startFiltrationCycle,
  completeFiltrationCycle,
} from '../services/filtrationCycles';
import { useAquasense } from '../services/useAquasense';
import { useDevice } from '../services/deviceContext';
import { filterDeviceRecords } from '../services/deviceScope';
import {
  calculateRemainingCycles,
  getValidCompletedCycles,
  getValidInProgressCycles,
} from '../services/filtrationCycleRecords';
import { classifyDataError } from '../services/networkErrors';

const MAX_VISIBLE_STEPS = 5;

function getRawAdc(reading) {
  const rawValue = reading?.raw_adc ?? reading?.turbidity_value ?? reading?.adc;
  const adc = rawValue === null || rawValue === undefined || rawValue === ''
    ? NaN : Number(rawValue);
  return Number.isInteger(adc) && adc >= 0 && adc <= 4095 ? adc : null;
}

function getVisibleStepNumbers(totalSteps, focusStep) {
  const total = Math.max(totalSteps || 0, focusStep || 0);
  if (total <= 0) return [];
  const count = Math.min(total, MAX_VISIBLE_STEPS);
  const first = Math.max(1, Math.min(focusStep - 2, total - count + 1));
  return Array.from({ length: count }, (_, index) => first + index);
}

export default function FiltrationCycleSection() {
  const showDialog = useThemedDialog();
  const { dark } = useTheme();
  const colors = getColors(dark);
  const {
    connectionMode,
    offlineModeEnabled,
    wifiApCycleState,
    isOwner,
    activeDeviceId,
    activeLatest,
    sensorCalibration,
  } = useAquasense();
  const { activeDevice } = useDevice();
  const [cycles, setCycles] = useState([]);
  const [cyclesDeviceId, setCyclesDeviceId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [busyDeviceId, setBusyDeviceId] = useState('');
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');

  const requestIdRef = React.useRef(0);
  const activeDeviceIdRef = React.useRef(activeDeviceId);
  const isOwnerRef = React.useRef(isOwner);
  const actionInFlightRef = React.useRef('');

  useLayoutEffect(() => {
    activeDeviceIdRef.current = activeDeviceId;
    isOwnerRef.current = isOwner;
  }, [activeDeviceId, isOwner]);

  const refresh = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    if (!activeDeviceId) {
      setCycles([]);
      setCyclesDeviceId('');
      setLoading(false);
      setLoadError('');
      return;
    }
    setLoading(true);
    try {
      const next = await getFiltrationCycles({
        deviceId: activeDeviceId,
        preferOffline: offlineModeEnabled || connectionMode !== 'wifi_online',
      });
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        setCycles(filterDeviceRecords(next, activeDeviceId));
        setCyclesDeviceId(activeDeviceId);
        setLoadError('');
      }
    } catch (error) {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        const dataError = classifyDataError(error);
        console.error('[Data] Filtration-cycle request failed', {
          kind: dataError.kind,
          code: error?.code || '',
          status: Number(error?.status || error?.context?.status || 0),
        });
        setLoadError(dataError.message);
      }
    } finally {
      if (requestId === requestIdRef.current && activeDeviceIdRef.current === activeDeviceId) {
        setLoading(false);
      }
    }
  }, [activeDeviceId, connectionMode, offlineModeEnabled]);

  useEffect(() => {
    const timer = setTimeout(() => { void refresh(); }, 0);
    return () => clearTimeout(timer);
  }, [refresh, wifiApCycleState]);

  const visibleCycles = cyclesDeviceId === activeDeviceId
    ? filterDeviceRecords(cycles, activeDeviceId)
    : [];
  const cyclesLoaded = cyclesDeviceId === activeDeviceId;
  const visibleLoading = Boolean(activeDeviceId && (
    !loadError && (loading || !cyclesLoaded)
  ));
  const visibleBusy = busyDeviceId === activeDeviceId && busy;
  const completedRecords = visibleCycles.filter((cycle) => cycle.status === 'completed');
  const completed = getValidCompletedCycles(completedRecords, activeDeviceId);
  const activeRecords = visibleCycles.filter((cycle) => cycle.status === 'in_progress');
  const activeCycles = getValidInProgressCycles(activeRecords, activeDeviceId);
  const activeCycle = activeCycles.length === 1 && activeRecords.length === 1
    ? activeCycles[0]
    : null;
  const hasInvalidActiveCycle = activeCycles.length > 1 || activeRecords.length > activeCycles.length;

  const configuredTargetValue = activeDevice?.total_cycles;
  const configuredTarget = configuredTargetValue === null
      || configuredTargetValue === undefined
      || configuredTargetValue === ''
    ? null
    : Number(configuredTargetValue);
  const passTarget = Number.isSafeInteger(configuredTarget) && configuredTarget >= 0
    ? configuredTarget
    : null;
  const configuredRemaining = passTarget === null
    ? null
    : calculateRemainingCycles(passTarget, completed.length);
  const adcRecommendation = estimateAdcCycleRecommendation({
    deviceId: activeDeviceId,
    cycles: completed,
    calibration: sensorCalibration,
  });
  const hasSensorEstimate = adcRecommendation.status === 'estimated'
    || adcRecommendation.status === 'target_reached';
  const estimatedTarget = hasSensorEstimate ? adcRecommendation.recommendedTotalCycles : null;
  const displayTarget = estimatedTarget ?? passTarget;
  const remainingPasses = hasSensorEstimate
    ? adcRecommendation.estimatedRemainingCycles
    : configuredRemaining;
  const lastRecordedPass = visibleCycles.reduce((maximum, cycle) => {
    const number = Number(cycle.cycle_number);
    return Number.isSafeInteger(number) && number > maximum ? number : maximum;
  }, 0);
  const nextPassNumber = lastRecordedPass + 1;
  const targetReached = (adcRecommendation.status === 'target_reached'
    || (estimatedTarget === null && configuredRemaining === 0))
    && !activeCycle && !hasInvalidActiveCycle;
  const focusStep = activeCycle
    ? activeCycle.cycle_number
    : targetReached
      ? displayTarget
      : nextPassNumber;
  const stepNumbers = getVisibleStepNumbers(displayTarget, focusStep);
  const completedPassNumbers = new Set(completed.map((cycle) => cycle.cycle_number));

  if (!activeDeviceId) {
    return (
      <Card>
        <View style={styles.headerRow}>
          <Text style={[styles.title, { color: colors.textStrong }]}>Filtration Cycles</Text>
          <Text style={[styles.headerStatus, { color: colors.mutedText }]}>NO DATA</Text>
        </View>

        <View style={styles.countRow}>
          <View style={styles.countCopy}>
            <Text style={[styles.countValue, { color: colors.textStrong }]}>—</Text>
            <Text style={[styles.countLabel, { color: colors.mutedText }]}>cycle estimate unavailable</Text>
          </View>
        </View>

        <Text style={[styles.explanation, { color: colors.mutedText }]}>
          Filtration progress and cycle recommendations will appear here when sensor data is available.
        </Text>

        <View style={styles.stepper}>
          {[1, 2, 3].map((stepNumber, index) => (
            <View key={stepNumber} style={styles.stepGroup}>
              <View style={styles.stepLineRow}>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: colors.divider },
                  index === 0 && styles.hiddenStepLine,
                ]} />
                <View style={[
                  styles.stepDot,
                  { backgroundColor: colors.softSurface, borderColor: colors.buttonBorder },
                ]}>
                  <Text style={[styles.stepNumber, { color: colors.mutedText }]}>—</Text>
                </View>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: colors.divider },
                  index === 2 && styles.hiddenStepLine,
                ]} />
              </View>
              <Text style={[styles.stepLabel, { color: colors.mutedText }]}>Cycle {stepNumber}</Text>
            </View>
          ))}
        </View>

        <View style={[styles.subStatus, { borderBottomColor: colors.divider }]}>
          <Text style={[styles.subStatusText, { color: colors.mutedText }]}>No saved cycles</Text>
          <Text style={[styles.subStatusText, styles.subStatusRight, { color: colors.mutedText }]}>Waiting for data</Text>
        </View>

        <View style={[styles.divider, { backgroundColor: colors.divider }]} />
        <Button title="Start Cycle" disabled height={46} />
      </Card>
    );
  }

  const runAction = async (action) => {
    const deviceId = activeDeviceId;
    if (!deviceId || activeDeviceIdRef.current !== deviceId) return;
    if (!isOwnerRef.current) {
      setActionError('Connect to the ESP32 first.');
      return;
    }
    if (actionInFlightRef.current === deviceId) return;
    actionInFlightRef.current = deviceId;
    setBusyDeviceId(deviceId);
    setBusy(true);
    setActionError('');
    try {
      await action();
      await refresh();
    } catch (error) {
      setActionError(error?.message || 'The filtration cycle action failed.');
      await refresh();
    } finally {
      setBusy(false);
      actionInFlightRef.current = '';
    }
  };

  const startCycle = async () => {
    if (!activeDeviceId) throw new Error('Connect to the ESP32 first.');
    if (activeRecords.length) {
      throw new Error('An active cycle is already recorded. Refresh cycle data before starting another.');
    }
    await startFiltrationCycle({
      deviceId: activeDeviceId,
      isOwner,
      offlineMode: offlineModeEnabled || connectionMode !== 'wifi_online',
      keepConnected: false,
      latestTurbidity: getRawAdc(activeLatest),
    });
  };

  const confirmCompletion = () => {
    if (!activeCycle || !isOwner || visibleBusy || visibleLoading || hasInvalidActiveCycle) return;
    showDialog(
      'Complete filtration cycle?',
      'Confirm that you manually finished this filtration cycle.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Done Cycle',
          onPress: () => {
            void runAction(() => completeFiltrationCycle(activeCycle.id, {
              deviceId: activeDeviceId,
              isOwner,
              offlineMode: offlineModeEnabled || connectionMode !== 'wifi_online',
              keepConnected: false,
              latestTurbidity: getRawAdc(activeLatest),
            }));
          },
        },
      ],
    );
  };

  const completedValue = visibleLoading
    ? '…'
    : !cyclesLoaded
      ? '--'
      : String(completed.length);
  return (
    <Card>
      <View style={styles.headerRow}>
        <Text style={[styles.title, { color: colors.textStrong }]}>Filtration Cycles</Text>
        {activeCycle ? (
          <Text style={[styles.headerStatus, { color: colors.mutedText }]}>IN PROGRESS</Text>
        ) : null}
      </View>

      <View style={styles.countRow}>
        <View style={styles.countCopy}>
          <Text
            accessibilityLabel={targetReached
              ? 'Target reached'
              : remainingPasses === null
                ? 'Cycle estimate unavailable'
                : `${remainingPasses} cycles remaining`}
            style={[
              styles.countValue,
              targetReached && styles.targetReached,
              { color: colors.textStrong },
            ]}
          >
            {targetReached ? 'Clear Reference Reached' : remainingPasses === null ? '—' : remainingPasses}
          </Text>
          <Text style={[styles.countLabel, { color: colors.mutedText }]}>
            {targetReached
              ? 'Captured clear reference reached'
              : remainingPasses === null
                ? 'Estimate unavailable'
                : hasSensorEstimate
                  ? 'estimated cycles remaining'
                  : 'configured cycles remaining'}
          </Text>
        </View>
        {displayTarget !== null ? (
          <Text style={[styles.targetLabel, { color: colors.mutedText }]}>
            {`of ${displayTarget} ${hasSensorEstimate ? 'estimated' : 'configured'}`}
          </Text>
        ) : null}
      </View>

      <Text style={[styles.explanation, { color: colors.mutedText }]}>
        {hasSensorEstimate
          ? 'Estimated from completed-cycle ADC readings and your saved clear reference. This is not a water-safety result.'
          : passTarget !== null
            ? 'This is a configured cycle count, not a sensor-based prediction.'
            : adcRecommendation.reason}
      </Text>

      <View style={styles.stepper}>
        {stepNumbers.map((stepNumber, index) => {
          const isCompleted = completedPassNumbers.has(stepNumber);
          const isActive = activeCycle?.cycle_number === stepNumber;
          const isFocused = isCompleted || isActive;
          const leftStepCompleted = index > 0
            && completedPassNumbers.has(stepNumbers[index - 1]);
          const rightStepCompleted = completedPassNumbers.has(stepNumber);
          return (
            <View key={stepNumber} style={styles.stepGroup}>
              <View style={styles.stepLineRow}>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: leftStepCompleted ? colors.primary : colors.divider },
                  index === 0 && styles.hiddenStepLine,
                ]} />
                <View style={[
                  styles.stepDot,
                  {
                    backgroundColor: isFocused ? colors.primary : colors.softSurface,
                    borderColor: isFocused ? colors.primary : colors.buttonBorder,
                  },
                ]}>
                  <Text style={[
                    styles.stepNumber,
                    { color: isFocused ? colors.accentText : colors.mutedText },
                  ]}>
                    {stepNumber}
                  </Text>
                </View>
                <View style={[
                  styles.stepLine,
                  { backgroundColor: rightStepCompleted ? colors.primary : colors.divider },
                  index === stepNumbers.length - 1 && styles.hiddenStepLine,
                ]} />
              </View>
              <Text style={[
                styles.stepLabel,
                { color: isFocused ? colors.textStrong : colors.mutedText },
              ]}>
                {`Step ${stepNumber}`}
              </Text>
            </View>
          );
        })}
      </View>

      <View style={[styles.subStatus, { borderBottomColor: colors.divider }]}>
        <Text style={[styles.subStatusText, { color: colors.mutedText }]}>
          {visibleLoading ? 'Loading cycles…' : `${completedValue} completed`}
        </Text>
        <Text style={[styles.subStatusText, styles.subStatusRight, { color: colors.textStrong }]}>
          {activeCycle
            ? `Cycle ${activeCycle.cycle_number}${displayTarget === null ? '' : ` of ${displayTarget}`} · in progress`
            : targetReached
              ? 'Clear reference reached'
              : `Next · Cycle ${nextPassNumber}`}
        </Text>
      </View>

      {activeCycle ? (
        <Text style={[styles.instruction, { color: colors.textStrong }]}>
          Complete the filtration manually, then tap Done Cycle.
        </Text>
      ) : null}

      {loadError ? (
        <View>
          <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
            {loadError}
          </Text>
          <Button
            title={loading ? 'Retrying…' : 'Retry cycle data'}
            icon="refresh"
            variant="ghost"
            height={40}
            style={styles.retryButton}
            loading={loading}
            disabled={loading}
            onPress={() => { void refresh(); }}
          />
        </View>
      ) : null}
      {actionError ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
          {actionError}
        </Text>
      ) : null}
      {hasInvalidActiveCycle ? (
        <Text accessibilityRole="alert" style={[styles.error, { color: colors.danger }]}>
          Active cycle records are inconsistent. Refresh before continuing.
        </Text>
      ) : null}

      <View style={[styles.divider, { backgroundColor: colors.divider }]} />
      <Button
        title={targetReached
          ? 'Clear Reference Reached'
          : visibleBusy
            ? activeCycle ? 'Saving Cycle…' : 'Starting Cycle…'
            : activeCycle
              ? 'Done Cycle'
              : 'Start Cycle'}
        loading={visibleBusy}
        onPress={activeCycle
          ? confirmCompletion
          : () => { void runAction(startCycle); }}
        disabled={
          !isOwner
          || !activeDeviceId
          || visibleLoading
          || visibleBusy
          || Boolean(loadError)
          || hasInvalidActiveCycle
          || targetReached
        }
        height={46}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 14, paddingBottom: 12 },
  title: { fontSize: 11, fontWeight: '700', letterSpacing: 1.1 },
  headerStatus: { fontSize: 9, fontWeight: '700', letterSpacing: 0.8 },
  countRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 },
  countCopy: { flex: 1 },
  countValue: { fontSize: 38, lineHeight: 44, fontWeight: '700', fontVariant: ['tabular-nums'] },
  targetReached: { fontSize: 24, lineHeight: 30 },
  countLabel: { fontSize: 11, marginTop: 1 },
  targetLabel: { fontSize: 10, paddingBottom: 2, fontVariant: ['tabular-nums'] },
  explanation: { fontSize: 10, lineHeight: 15, marginTop: 6, marginBottom: 18 },
  stepper: { flexDirection: 'row', marginBottom: 16 },
  stepGroup: { flex: 1, minWidth: 0, alignItems: 'center' },
  stepLineRow: { width: '100%', height: 28, flexDirection: 'row', alignItems: 'center' },
  stepLine: { flex: 1, height: 1 },
  hiddenStepLine: { opacity: 0 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepNumber: { fontSize: 10, fontWeight: '700', fontVariant: ['tabular-nums'] },
  stepLabel: { fontSize: 9, lineHeight: 13, marginTop: 5, textAlign: 'center' },
  subStatus: { flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderBottomWidth: 1, paddingBottom: 10 },
  subStatusText: { flex: 1, fontSize: 10, lineHeight: 14, fontVariant: ['tabular-nums'] },
  subStatusRight: { textAlign: 'right' },
  instruction: { fontSize: 12, lineHeight: 18, marginTop: 12 },
  error: { fontSize: 11, lineHeight: 16, marginTop: 10 },
  retryButton: { alignSelf: 'flex-start', marginTop: 8, paddingHorizontal: 12 },
  divider: { height: 1, marginTop: 14, marginBottom: 12 },
});
