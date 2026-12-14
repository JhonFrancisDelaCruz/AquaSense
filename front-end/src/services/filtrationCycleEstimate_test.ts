import { estimatePossibleFiltrationCycles } from "./filtrationCycleEstimate.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function readings(values: number[], startMs = Date.UTC(2026, 11, 15, 0, 0, 0)) {
  return values.map((clarity, index) => ({
    id: `reading-${index}`,
    clarity_percentage: clarity,
    created_at: new Date(startMs + index * 5000).toISOString(),
  }));
}

Deno.test("stable clarity improvement returns a possible cycle range", () => {
  const result = estimatePossibleFiltrationCycles(readings([
    50, 51, 50, 49, 50,
    62, 63, 62, 61, 62,
  ]));
  assert(result.minimum === 1, "12-point improvement after the noise buffer should have a one-cycle minimum");
  assert(result.maximum === 2, "the estimate should expose its uncertainty as a range");
});

Deno.test("small clarity fluctuations remain inside the noise deadband", () => {
  const result = estimatePossibleFiltrationCycles(readings([
    50, 51, 50, 49, 50,
    51, 50, 52, 50, 51,
  ]));
  assert(result.minimum === 0 && result.maximum === 0, "minor fluctuations must not increase the cycle estimate");
});

Deno.test("unstable latest readings do not produce a count", () => {
  const result = estimatePossibleFiltrationCycles(readings([
    50, 50, 51, 49, 50,
    60, 65, 58, 64, 61,
  ]));
  assert(result.minimum === null && result.maximum === null, "a spread greater than three points must be unavailable");
});

Deno.test("a long measurement gap starts a new estimation session", () => {
  const old = readings([30, 31, 30, 29, 30]);
  const recent = readings([70, 71, 70, 69, 70], Date.UTC(2026, 11, 15, 2, 0, 0));
  const result = estimatePossibleFiltrationCycles([...old, ...recent]);
  assert(result.minimum === null && result.maximum === null, "readings from separate sessions must not be compared");
});

Deno.test("invalid clarity percentages are ignored and do not get calculated from NTU", () => {
  const input = readings([50, 50, 50, 50, 50, 62, 62, 62, 62, 62])
    .map((reading, index) => index === 9 ? { ...reading, clarity_percentage: null, ntu_value: 0 } : reading);
  const result = estimatePossibleFiltrationCycles(input);
  assert(result.minimum === null && result.maximum === null, "missing firmware clarity must not be replaced by NTU");
});

Deno.test("insufficient readings remain unavailable", () => {
  const result = estimatePossibleFiltrationCycles(readings([50, 51, 50, 49, 50, 60]));
  assert(result.minimum === null && result.maximum === null, "at least ten readings are required");
});

Deno.test("repeated polls of the same firmware timestamp count as one observation", () => {
  const repeated = readings([50, 51, 50, 49, 50, 62, 63, 62, 61, 62]);
  const duplicates = repeated.flatMap((reading) => [
    reading,
    { ...reading, id: `${reading.id}-duplicate` },
  ]);
  const result = estimatePossibleFiltrationCycles(duplicates);
  assert(result.minimum === 1 && result.maximum === 2, "duplicate polls must not inflate the sample count or change the estimate");
  const onlyDuplicates = repeated.slice(0, 5).flatMap((reading) => [
    reading,
    { ...reading, id: `${reading.id}-duplicate` },
  ]);
  const insufficient = estimatePossibleFiltrationCycles(onlyDuplicates);
  assert(insufficient.minimum === null, "five unique timestamps must not become ten observations");
});
