import {
  getOfflineAlerts,
  markOfflineAlertRead,
  saveOfflineAlert,
} from './offlineStorage';
import { requireDeviceId } from './deviceScope';

export const ALERT_DEFINITIONS = {
  device_offline: {
    title: 'Device Offline',
    description: 'The ESP32 connection was lost.',
    severity: 'critical',
  },
  device_online: {
    title: 'Device Online',
    description: 'The ESP32 is connected over local Wi-Fi.',
    severity: 'info',
  },
  sensor_disconnected: {
    title: 'Sensor Disconnected',
    description: 'The turbidity sensor returned an invalid reading. Check its connection.',
    severity: 'warning',
  },
  sensor_uncalibrated: {
    title: 'Sensor Uncalibrated',
    description: 'Calibration is not configured, so water quality cannot be reliably interpreted.',
    severity: 'warning',
  },
  filtration_cycle_started: {
    title: 'Filtration Cycle Started',
    description: 'A manual filtration cycle has started.',
    severity: 'info',
  },
  filtration_cycle_completed: {
    title: 'Filtration Cycle Completed',
    description: 'A manual filtration cycle has completed.',
    severity: 'info',
  },
};

export async function recordAlertEvent(deviceId, eventType, eventKey, createdAt = new Date().toISOString()) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const definition = ALERT_DEFINITIONS[eventType];
  if (!definition || typeof eventKey !== 'string' || !eventKey) {
    throw new Error('A valid alert type and event key are required.');
  }

  const alert = {
    id: `local-alert:${eventKey}`,
    device_id: scopedDeviceId,
    event_type: eventType,
    event_key: eventKey,
    title: definition.title,
    description: definition.description,
    message: definition.description,
    severity: definition.severity,
    is_read: false,
    is_synced: false,
    created_at: createdAt,
    source_mode: 'app_event',
  };
  await saveOfflineAlert(alert);
  return alert;
}

export async function recordSensorUncalibratedAlert(deviceId, eventKey) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const alerts = await getOfflineAlerts(scopedDeviceId);
  const activeAlert = alerts.find((alert) => (
    alert.event_type === 'sensor_uncalibrated' && !alert.is_read
  ));
  if (activeAlert) return activeAlert;
  return recordAlertEvent(scopedDeviceId, 'sensor_uncalibrated', eventKey);
}

export async function resolveSensorUncalibratedAlerts(deviceId) {
  const scopedDeviceId = requireDeviceId(deviceId);
  const localAlerts = await getOfflineAlerts(scopedDeviceId);
  for (const alert of localAlerts) {
    if (alert.event_type === 'sensor_uncalibrated' && !alert.is_read) {
      await markOfflineAlertRead(scopedDeviceId, alert.id);
    }
  }
}
