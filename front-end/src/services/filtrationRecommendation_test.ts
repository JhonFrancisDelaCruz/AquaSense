import {
  estimateAdcCycleRecommendation,
  estimateCycleRecommendation,
} from "./filtrationRecommendation.js";
import {
  calculateRemainingCycles,
  calculateCycleProgress,
  getValidCompletedCycles,
  getValidInProgressCycles,
} from "./filtrationCycleRecords.js";

const deviceId = "4427891b-7a76-4512-b797-d158d8c4e619";
const otherDeviceId = "d2d267be-8583-42c1-8a74-e82145bb49d5";
const calibrationProfile = { id: "lab-curve-v1", validated: true };
const target = { ntu: 5, approved: true, source: "approved experiment record" };
const higherIsClearer = {
  clear_reference_adc: 1200,
  cloudy_reference_adc: 600,
  clear_threshold_adc: 1200,
  cloudy_threshold_adc: 600,
};

function measurements(values: number[], ownerDeviceId = deviceId) {
  return values.map((ntu, completed_cycles) => ({
    device_id: ownerDeviceId,
    source: "physical_sensor",
    calibration_profile_id: calibrationProfile.id,
    completed_cycles,
    ntu,
    measured_at: new Date(Date.UTC(2026, 0, completed_cycles + 1)).toISOString(),
  }));
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function completedCycles(values: number[], ownerDeviceId = deviceId) {
  return values.map((adc, index) => ({
    id: `cycle-${index + 1}`,
    device_id: ownerDeviceId,
    cycle_number: index + 1,
    start_operation_id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    completion_operation_id: `00000000-0000-4000-8001-${String(index + 1).padStart(12, "0")}`,
    started_at: new Date(Date.UTC(2026, 0, index + 1)).toISOString(),
    status: "completed",
    final_turbidity: adc,
    completed_at: new Date(Date.UTC(2026, 0, index + 1, 1)).toISOString(),
  }));
}

Deno.test("recommendation remains unavailable without validated calibration and approved target", () => {
  assert(
    estimateCycleRecommendation({ deviceId, measurements: measurements([100, 80, 60]), target }).status === "unavailable",
    "uncalibrated measurements must not be estimated",
  );
  assert(
    estimateCycleRecommendation({
      deviceId,
      measurements: measurements([100, 80, 60]),
      calibrationProfile,
    }).status === "unavailable",
    "a target without an approved source must not be assumed",
  );
});

Deno.test("insufficient calibrated history does not produce a cycle count", () => {
  const result = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([100, 80]),
    calibrationProfile,
    target,
  });
  assert(result.status === "unavailable", "two observations are not enough for this trend estimator");
  assert(result.recommendedTotalCycles === null, "unavailable recommendations have no cycle count");
});

Deno.test("a decreasing multi-cycle trend produces a transparent estimate", () => {
  const result = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([100, 80, 60]),
    calibrationProfile,
    target,
  });
  assert(result.status === "estimated", "a measured decreasing trend should be estimated");
  assert(result.recommendedTotalCycles === 5, "the fitted trend should predict the approved target crossing");
  assert(result.estimatedRemainingCycles === 3, "remaining cycles are relative to completed measurements");
});

Deno.test("flat or increasing turbidity does not claim progress", () => {
  const flat = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([50, 50, 50]),
    calibrationProfile,
    target,
  });
  const increasing = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([40, 50, 60]),
    calibrationProfile,
    target,
  });
  assert(flat.status === "unavailable", "flat measurements must not imply improvement");
  assert(increasing.status === "unavailable", "increasing measurements must not imply improvement");
  assert(increasing.reason?.includes("increased"), "increasing turbidity should be explained");
});

Deno.test("a latest-cycle increase or plateau invalidates an otherwise decreasing trend", () => {
  const rebound = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([100, 40, 50]),
    calibrationProfile,
    target,
  });
  const plateau = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([100, 40, 40]),
    calibrationProfile,
    target,
  });
  assert(rebound.status === "unavailable", "a latest-cycle increase must not be hidden by earlier improvement");
  assert(rebound.reason?.includes("increased"), "the latest increase should be explained");
  assert(plateau.status === "unavailable", "a latest-cycle plateau needs more measurement evidence");
});

Deno.test("another device's measurement invalidates the recommendation", () => {
  const result = estimateCycleRecommendation({
    deviceId,
    measurements: [...measurements([100, 80, 60]), ...measurements([30], otherDeviceId)],
    calibrationProfile,
    target,
  });
  assert(result.status === "unavailable", "cross-device measurements must not be combined");
});

Deno.test("measurements without explicit device identity cannot be used", () => {
  const unscoped = measurements([100, 80, 60]).map(({ device_id, ...measurement }) => measurement);
  const result = estimateCycleRecommendation({
    deviceId,
    measurements: unscoped,
    calibrationProfile,
    target,
  });
  assert(result.status === "unavailable", "unscoped measurements must not be attributed to a device");
});

Deno.test("reaching the approved target does not claim water is safe", () => {
  const result = estimateCycleRecommendation({
    deviceId,
    measurements: measurements([10, 7, 4]),
    calibrationProfile,
    target,
  });
  assert(result.status === "target_reached", "the target-reached state should be explicit");
  assert(result.estimatedRemainingCycles === 0, "no additional cycles are estimated after target crossing");
  assert(result.reason?.includes("does not establish water safety"), "the safety caveat must remain visible");
});

Deno.test("ADC estimate requires three complete, device-scoped cycle readings and captured calibration", () => {
  const insufficient = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([800, 900]),
    calibration: higherIsClearer,
  });
  const uncalibrated = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([800, 900, 1000]),
  });
  const missingFinal = estimateAdcCycleRecommendation({
    deviceId,
    cycles: [...completedCycles([800, 900]), { ...completedCycles([1000])[0], id: "cycle-3", final_turbidity: null }],
    calibration: higherIsClearer,
  });
  assert(insufficient.status === "unavailable", "two cycle readings must not be enough");
  assert(uncalibrated.status === "unavailable", "an uncaptured clear threshold must not be assumed");
  assert(missingFinal.status === "unavailable", "missing final ADC data must not be interpolated");
});

Deno.test("ADC estimate follows captured sensor direction and refuses cross-device data", () => {
  const higherTrend = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([800, 900, 1000]),
    calibration: higherIsClearer,
  });
  const lowerTrend = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([3000, 2800, 2600]),
    calibration: {
      clear_reference_adc: 2400,
      cloudy_reference_adc: 3600,
      clear_threshold_adc: 2400,
      cloudy_threshold_adc: 3600,
    },
  });
  const mixedDevices = estimateAdcCycleRecommendation({
    deviceId,
    cycles: [...completedCycles([800, 900, 1000]), ...completedCycles([700], otherDeviceId)],
    calibration: higherIsClearer,
  });
  assert(higherTrend.status === "estimated", "higher-is-clearer response should be honored");
  assert(higherTrend.estimatedRemainingCycles === 2, "estimate should use the measured distance to the captured clear threshold");
  assert(lowerTrend.status === "unavailable", "this SEN0189 installation requires higher ADC values for clearer water");
  assert(lowerTrend.reason?.includes("Clear reference ADC must be higher"), "unsupported reversed calibration should be explained");
  assert(mixedDevices.status === "unavailable", "readings from another device must not be combined");
});

Deno.test("ADC estimate rejects non-improving trends and labels the relative threshold only", () => {
  const rebound = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([1000, 900, 850]),
    calibration: higherIsClearer,
  });
  const reached = estimateAdcCycleRecommendation({
    deviceId,
    cycles: completedCycles([800, 1000, 1200]),
    calibration: higherIsClearer,
  });
  assert(rebound.status === "unavailable", "a latest cycle that moves away from clear must not be estimated");
  assert(reached.status === "target_reached", "reaching the captured clear threshold should produce zero remaining");
  assert(reached.estimatedRemainingCycles === 0, "relative threshold crossing should not imply more cycles");
  assert(reached.reason?.includes("does not establish water safety"), "the relative indicator must not imply potable water");
});

Deno.test("only unique, well-formed completed cycles count toward totals", () => {
  const valid = completedCycles([800, 900])[0];
  const records = [
    valid,
    { ...valid },
    { ...completedCycles([1000])[0], status: "in_progress", completed_at: null },
    { ...completedCycles([1100])[0], cancelled_at: "2026-01-02T00:00:00.000Z" },
    { ...completedCycles([1200])[0], completion_operation_id: null },
    { ...completedCycles([1300])[0], completed_at: "2025-12-31T23:00:00.000Z" },
    { ...completedCycles([1400])[0], device_id: otherDeviceId },
  ];
  assert(getValidCompletedCycles(records, deviceId).length === 1, "invalid and duplicate records must not inflate completed cycles");
});

Deno.test("remaining cycles require a configured nonnegative total", () => {
  assert(calculateRemainingCycles(null, 2) === null, "an unconfigured total must not be invented");
  assert(calculateRemainingCycles(5, 2) === 3, "remaining cycles equal total minus valid completed cycles");
  assert(calculateRemainingCycles(2, 5) === 0, "remaining cycles cannot become negative");
  assert(calculateRemainingCycles(0, 0) === 0, "a configured zero-cycle total remains a valid configuration");
});

Deno.test("active cycle progress uses completed cycles and a valid estimate", () => {
  assert(calculateCycleProgress(1, 7) === 14, "one of seven cycles is 14 percent");
  assert(calculateCycleProgress(0, 5) === 0, "zero completed cycles is zero percent");
  assert(calculateCycleProgress(8, 7) === 100, "progress is clamped to 100 percent");
  assert(calculateCycleProgress(2, null) === null, "missing estimates display unavailable");
  assert(calculateCycleProgress(2, 0) === null, "invalid zero estimates are unavailable");
});

Deno.test("in-progress and duplicate cycle records never count as completed", () => {
  const active = {
    ...completedCycles([800])[0],
    status: "in_progress",
    completion_operation_id: null,
    completed_at: null,
  };
  const duplicateActive = { ...active };
  assert(getValidInProgressCycles([active, duplicateActive], deviceId).length === 1, "an active record should be deduplicated");
  assert(getValidCompletedCycles([active], deviceId).length === 0, "an active record must not increase the completed count");
});
