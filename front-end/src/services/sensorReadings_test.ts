import {
  isSensorReadingStale,
  isValidSensorReading,
  mergeSensorReadings,
  selectLatestSensorReading,
  selectRepresentativeSensorReadings,
  selectRepresentativeNtuReadings,
} from "./sensorReadings.js";
import { normalizeCalibratedNtuValue } from "./ntuMeasurements.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test("latest sensor selection uses the newest valid firmware NTU reading", () => {
  const now = Date.parse("2026-01-01T00:02:00Z");
  const older = { id: "older", data_source: "physical_sensor", ntu_value: 1800.25, created_at: "2026-01-01T00:00:00Z" };
  const latest = { id: "latest", data_source: "physical_sensor", ntu_value: 2200.5, created_at: "2026-01-01T00:01:00Z" };
  const invalid = { id: "invalid", data_source: "physical_sensor", ntu_value: 3001, created_at: "2026-01-01T00:01:30Z" };
  assert(selectLatestSensorReading([latest, invalid, older], now)?.id === "latest", "invalid newer NTU must not override latest valid reading");
  assert(isValidSensorReading(latest, now), "firmware NTU in range should be valid");
  assert(!isValidSensorReading({ ...latest, data_source: "unverified" }, now), "unverified history must not be live data");
});

Deno.test("realtime inserts merge with snapshots and become latest", () => {
  const snapshot = { id: "snapshot", device_reading_id: "reading-1", device_id: "device-1", data_source: "physical_sensor", ntu_value: 1800.25, created_at: "2026-01-01T00:00:00Z" };
  const realtime = { id: "realtime", device_reading_id: "reading-2", device_id: "device-1", data_source: "physical_sensor", ntu_value: 2200.5, created_at: "2026-01-01T00:01:00Z" };
  const merged = mergeSensorReadings([snapshot], [realtime]);
  assert(merged.length === 2, "snapshot and realtime rows should both be retained");
  assert(selectLatestSensorReading(merged, Date.parse("2026-01-01T00:02:00Z"))?.device_reading_id === "reading-2", "new realtime row should drive latest display");
  assert(mergeSensorReadings([snapshot], [{ ...snapshot }]).length === 1, "duplicate database rows should be deduplicated");
});

Deno.test("out-of-order duplicates keep the newest NTU value", () => {
  const newest = { id: "latest-row", device_reading_id: "same-reading", data_source: "physical_sensor", ntu_value: 500.5, created_at: "2026-01-01T00:02:00Z" };
  const older = { id: "old-row", device_reading_id: "same-reading", data_source: "physical_sensor", ntu_value: 970.25, created_at: "2026-01-01T00:01:00Z" };
  const merged = mergeSensorReadings([newest], [older]);
  assert(merged.length === 1, "same reading identity must not plot twice");
  assert(merged[0].id === "latest-row", "older response must not replace newer reading");
  assert(selectLatestSensorReading(merged, Date.parse("2026-01-01T00:03:00Z"))?.ntu_value === 500.5, "newest NTU remains latest");
});

Deno.test("NTU zero is retained as a valid reading", () => {
  const values = [975.25, 980.5, 0, 0, 5.25, 500.5, 975.75];
  const readings = values.map((value, index) => ({
    id: `reading-${index}`,
    device_reading_id: `reading-${index}`,
    data_source: "physical_sensor",
    ntu_value: value,
    created_at: new Date(Date.parse("2026-01-01T00:00:00Z") + index * 1000).toISOString(),
  }));
  const merged = mergeSensorReadings([], readings);
  const latest = selectLatestSensorReading(merged, Date.parse("2026-01-01T00:01:00Z"));
  assert(merged.length === values.length, "each distinct sample should be retained");
  assert(merged.some((reading) => reading.ntu_value === 0), "zero NTU must not be treated as missing");
  assert(latest?.ntu_value === 975.75, "last sample should remain latest");
});

Deno.test("representative NTU graph samples retain extrema and chronological history", () => {
  const cachedReadings = Array.from({ length: 100 }, (_, index) => ({
    id: `cached-${index}`,
    device_reading_id: `cached-${index}`,
    data_source: "physical_sensor",
    ntu_value: index === 25 ? 500.5 : index === 60 ? 3000 : 975.25,
    created_at: new Date(Date.parse("2026-01-01T00:00:00Z") + index * 60000).toISOString(),
    synced: true,
  }));
  const selected = selectRepresentativeSensorReadings(cachedReadings, 10);
  assert(selected.length <= 10, "graph sampling respects point limit");
  assert(selected.some((reading) => reading.ntu_value === 500.5), "low NTU extrema remain visible");
  assert(selected.some((reading) => reading.ntu_value === 3000), "high NTU extrema remain visible");
  assert(selected.every((reading, index) => index === 0 || Date.parse(selected[index - 1].created_at) <= Date.parse(reading.created_at)), "samples remain chronological");
  assert(selectRepresentativeSensorReadings([], 10).length === 0, "empty history remains empty");
});

Deno.test("sensor freshness distinguishes current, stale, and invalid timestamps", () => {
  const now = Date.parse("2026-01-01T00:03:00Z");
  const recent = { ntu_value: 1800.5, created_at: "2026-01-01T00:02:00Z" };
  const stale = { ntu_value: 1800.5, created_at: "2026-01-01T00:00:00Z" };
  assert(!isSensorReadingStale(recent, now), "recent reading should not be stale");
  assert(isSensorReadingStale(stale, now), "older than two minutes should be stale");
  assert(isSensorReadingStale({ ...recent, created_at: "invalid" }, now), "invalid timestamp should be stale");
});

Deno.test("firmware NTU works without ADC, voltage, or app calibration metadata", () => {
  const reading = {
    id: "new-reading",
    device_reading_id: "new-reading",
    data_source: "physical_sensor",
    ntu_value: 125.4,
    created_at: "2026-01-01T00:01:00Z",
  };
  assert(isValidSensorReading(reading), "valid NTU does not require ADC or voltage");
  assert(selectLatestSensorReading([reading], Date.parse("2026-01-01T00:02:00Z"))?.id === "new-reading", "firmware NTU drives latest-reading status");
  assert(normalizeCalibratedNtuValue(reading) === 125.4, "app uses received NTU directly");
  assert(selectRepresentativeNtuReadings([reading]).length === 1, "firmware NTU appears in graph");
  assert(!isValidSensorReading({ ...reading, ntu_value: 3001 }), "out-of-range NTU is rejected");
});


Deno.test("clarity-only physical sensor readings drive Water Clarity when NTU is absent", () => {
  const clarityOnly = {
    id: "clarity-only",
    device_reading_id: "clarity-only",
    data_source: "physical_sensor",
    ntu_value: null,
    clarity_percentage: 63.25,
    created_at: "2026-01-01T00:01:00Z",
  };
  assert(isValidSensorReading(clarityOnly), "valid clarity percentage should be accepted without NTU");
  assert(selectLatestSensorReading([clarityOnly])?.clarity_percentage === 63.25, "clarity-only row should drive the latest sensor reading");
  assert(!isValidSensorReading({ ...clarityOnly, clarity_percentage: 101 }), "out-of-range clarity should be rejected when NTU is absent");
});
