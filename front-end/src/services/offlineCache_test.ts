import {
  mergeCachedCycles,
  mergeCachedReadings,
} from './offlineCache.js';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const deviceId = '11111111-1111-4111-8111-111111111111';

Deno.test('cloud reading cache stores NTU only and preserves pending local uploads', () => {
  const pending = {
    id: 'offline:reading-pending',
    device_id: deviceId,
    device_reading_id: 'reading-pending',
    data_source: 'physical_sensor',
    ntu_value: 1200,
    created_at: '2026-01-01T00:02:00Z',
    synced: false,
  };
  const cached = {
    id: 8,
    device_id: deviceId,
    device_reading_id: 'reading-cached',
    data_source: 'physical_sensor',
    ntu_value: 1800,
    created_at: '2026-01-01T00:01:00Z',
    synced: true,
  };
  const merged = mergeCachedReadings([pending, cached], [
    { ...pending, id: 9, synced: true },
    { ...cached, ntu_value: 1900 },
    { ...cached, id: 10, device_reading_id: 'invalid', ntu_value: 5000 },
    {
      id: 11,
      device_id: deviceId,
      device_reading_id: 'reading-missing-ntu',
      data_source: 'physical_sensor',
      ntu_value: null,
      water_status: 'Uncalibrated',
      created_at: '2026-01-01T00:03:00Z',
    },
    {
      id: 12,
      device_id: deviceId,
      device_reading_id: 'reading-ntu',
      data_source: 'physical_sensor',
      ntu_value: 125.4,
      water_status: 'Warning',
      created_at: '2026-01-01T00:04:00Z',
    },
  ], deviceId);

  assert(merged.length === 3, 'only valid NTU readings should be cached');
  assert(merged.find((row) => row.device_reading_id === 'reading-pending')?.synced === false, 'pending local uploads must not be overwritten');
  assert(merged.find((row) => row.device_reading_id === 'reading-cached')?.ntu_value === 1900, 'synced cloud rows should refresh by NTU');
  assert(merged.find((row) => row.device_reading_id === 'reading-ntu')?.ntu_value === 125.4, 'valid NTU must be cached');
  assert(merged.every((row) => !('raw_adc' in row) && !('turbidity_value' in row) && !('sensor_voltage' in row)), 'cache records must not contain ADC or voltage fields');
});

Deno.test('cloud cycle cache preserves pending cycle updates and merges by operation ID', () => {
  const pending = {
    id: 'offline-cycle-op-1',
    device_id: deviceId,
    start_operation_id: 'op-1',
    started_at: '2026-01-01T00:00:00Z',
    status: 'completed',
    synced: false,
  };
  const merged = mergeCachedCycles([pending], [{
    ...pending,
    id: 'cloud-cycle-1',
    status: 'in_progress',
    synced: true,
  }], deviceId);

  assert(merged.length === 1, 'matching cycle operation IDs must not create duplicates');
  assert(merged[0].status === 'completed' && merged[0].synced === false, 'pending local cycle changes must remain queued');
});
