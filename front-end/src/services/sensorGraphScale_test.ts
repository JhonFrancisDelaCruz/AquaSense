import { calculateSignalScale } from './sensorGraphScale.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('keeps a readable 400-ADC window for small sensor fluctuations', () => {
  const scale = calculateSignalScale([968, 972, 982]);
  assert(Math.abs((scale.max - scale.min) - 400) < 0.001, 'small changes use a 400-ADC span');
  assert(scale.min <= 968 && scale.max >= 982, 'all readings remain visible');
});

Deno.test('expands the range when readings move farther apart', () => {
  const scale = calculateSignalScale([1000, 1400, 1800]);
  assert(scale.max - scale.min >= 1000, 'the graph expands beyond its minimum window');
  assert(scale.min <= 1000 && scale.max >= 1800, 'expanded range contains all readings');
});

Deno.test('shifts the minimum window at the 12-bit ADC boundaries', () => {
  const low = calculateSignalScale([0, 10]);
  const high = calculateSignalScale([4085, 3000]);
  assert(low.min === 0 && low.max >= 400, 'low values stay inside the NTU floor');
  assert(high.max === 4095 && high.min <= 3000, 'high values stay inside the ADC ceiling');
});

Deno.test('ignores invalid values and falls back to the full ADC range', () => {
  const scale = calculateSignalScale([null, NaN, -1, 4096]);
  assert(scale.min === 0 && scale.max === 4095, 'no valid readings use the full ADC range');
  const partial = calculateSignalScale([970, null, 980, 5000]);
  assert(partial.min <= 970 && partial.max >= 980, 'invalid values do not affect the scale');
});

Deno.test('uses the full range when the input spans the ADC range', () => {
  const scale = calculateSignalScale([0, 4095]);
  assert(scale.min === 0 && scale.max === 4095, 'the scale never exceeds 12-bit ADC bounds');
});
