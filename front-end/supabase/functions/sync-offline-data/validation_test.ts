import {
  applyAcknowledgements,
  isValidCycle,
  isValidReading,
  partitionBatch,
  prepareReadingForSync,
} from "./validation.ts";

const readingId = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";
const secondReadingId = "2eb8c96e-6cc4-4c86-afc1-df2865fd3ec6";
const startOperationId = "8d04d01f-71a2-4caa-a0b0-6a1cbfb5f9ae";
const completionOperationId = "4fb21392-e811-49ed-8a8e-17e1889195f7";
const deviceId = crypto.randomUUID();
const timestamp = "2026-12-05T02:00:00.000Z";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function reading(id: string, ntu = 123.4) {
  return {
    device_id: deviceId,
    device_reading_id: id,
    ntu_value: ntu,
    water_status: "Uncalibrated",
    created_at: timestamp,
  };
}

Deno.test("malformed NTU reading is isolated from valid records in a batch", () => {
  const { results, validItems } = partitionBatch(
    [reading(readingId), reading(secondReadingId, 3001)],
    isValidReading,
    "device_reading_id",
    "invalid_reading",
  );
  assert(validItems.length === 1, "only the valid firmware NTU record should be sent to SQL");
  assert(results[0].reason === "not_confirmed", "valid record awaits server confirmation");
  assert(results[1].reason === "invalid_reading", "out-of-range NTU should be rejected independently");
});

Deno.test("offline sync preserves exact firmware NTU and does not require ADC or voltage", () => {
  const withNtu = reading(readingId, 125.45);
  assert(isValidReading(withNtu), "valid firmware NTU should pass");
  const prepared = prepareReadingForSync(withNtu);
  assert(prepared.ntu_value === 125.45, "exact NTU decimal must be preserved");
  assert(!("turbidity_value" in prepared), "ADC compatibility field must not be sent");
  assert(!("sensor_voltage" in prepared), "sensor voltage must not be sent");
  assert(!("ntu_calibrated" in prepared), "app calibration flag must not be sent");
  assert(!("clarity_percentage" in prepared), "derived clarity must not be sent");
  assert(!isValidReading({ ...withNtu, ntu_value: 3001 }), "NTU above range must be rejected");
  assert(!isValidReading({ ...withNtu, ntu_value: -0.1 }), "negative NTU must be rejected");
  assert(!isValidReading({ ...withNtu, ntu_value: "125.45" }), "string NTU must be rejected");
  assert(!isValidReading({ ...withNtu, ntu_value: null }), "missing NTU must be rejected");
});

Deno.test("cycle cannot reuse its start operation ID as a completion", () => {
  const cycle = {
    device_id: deviceId,
    start_operation_id: startOperationId,
    completion_operation_id: startOperationId,
    cancellation_operation_id: null,
    status: "completed",
    started_at: timestamp,
    completed_at: "2026-12-05T02:10:00.000Z",
    cancelled_at: null,
    initial_turbidity: 123.4,
    final_turbidity: 100.25,
    measurement_unit: 'ntu',
  };
  assert(!isValidCycle(cycle), "reused operation IDs must be rejected");

  const validCycle = {
    device_id: deviceId,
    start_operation_id: startOperationId,
    completion_operation_id: completionOperationId,
    cancellation_operation_id: null,
    status: "completed",
    started_at: timestamp,
    completed_at: "2026-12-05T02:10:00.000Z",
    cancelled_at: null,
    initial_turbidity: 123.4,
    final_turbidity: 100.25,
    measurement_unit: 'ntu',
  };
  assert(isValidCycle(validCycle), "distinct valid operation IDs and NTU snapshots should pass");
});

Deno.test("partial or conflicting acknowledgements never mark failed records synced", () => {
  const input = [reading(readingId), reading(secondReadingId)];
  const { results, validItems } = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    results,
    validItems,
    [
      { device_reading_id: readingId, synced: true },
      { device_reading_id: secondReadingId, synced: false },
    ],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(results[0].synced, "confirmed record should be acknowledged");
  assert(!results[1].synced, "rejected record must remain pending");
});

Deno.test("retry requires a matching server acknowledgement", () => {
  const input = [reading(readingId)];
  const { results, validItems } = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    results,
    validItems,
    [{ device_reading_id: secondReadingId, synced: true }],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(!results[0].synced, "an acknowledgement for a different ID must not clear the queue");

  const retry = partitionBatch(input, isValidReading, "device_reading_id", "invalid_reading");
  applyAcknowledgements(
    retry.results,
    retry.validItems,
    [{ device_reading_id: readingId, synced: true }],
    "device_reading_id",
    (item) => item.device_reading_id,
  );
  assert(retry.results[0].synced, "a confirmed idempotent retry should be acknowledged");
});
