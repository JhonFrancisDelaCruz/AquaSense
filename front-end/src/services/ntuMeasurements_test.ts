import {
  formatNtuValue,
  getTurbidityProgressWidth,
  normalizeCalibratedNtuValue,
  normalizeClarityPercentage,
  normalizeNtuValue,
} from './ntuMeasurements.js';

declare const Deno: {
  test(name: string, fn: () => void): void;
};

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

Deno.test('accepts the numeric NTU supplied by firmware without recalculation', () => {
  assert(normalizeNtuValue(0) === 0, 'zero NTU is a real measurement');
  assert(normalizeNtuValue('125.4') === 125.4, 'numeric database values remain unchanged');
  assert(normalizeNtuValue(3000) === 3000, 'maximum NTU is accepted');
  assert(normalizeCalibratedNtuValue({ ntu_value: 125.4 }) === 125.4, 'NTU does not require voltage or a client calibration flag');
  assert(formatNtuValue(125.4) === '125.4 NTU', 'display formats the received NTU');
});

Deno.test('missing, malformed, and out-of-range values are unavailable', () => {
  for (const value of [null, undefined, '', 'not-a-number', -0.1, 3000.1, Infinity]) {
    assert(normalizeNtuValue(value) === null, `${String(value)} must not become an NTU reading`);
  }
  assert(normalizeCalibratedNtuValue({ ntu_value: null }) === null, 'missing NTU remains unavailable');
  assert(formatNtuValue(null) === '-- NTU', 'missing NTU is shown honestly');
});

Deno.test('measurement bar uses the received NTU value and measured responsive width', () => {
  for (const width of [160, 320, 480]) {
    for (const ntu of [0, 750, 1500, 2250, 3000]) {
      assert(
        getTurbidityProgressWidth(width, ntu) === width * ntu / 3000,
        `${ntu} NTU must occupy the same fraction of a ${width}px track`,
      );
    }
  }
  assert(getTurbidityProgressWidth(320, null) === 0, 'missing NTU must not fill the bar');
});


Deno.test('uses only the ESP32-provided clarity percentage', () => {
  assert(normalizeClarityPercentage(0) === 0, 'zero percent is valid');
  assert(normalizeClarityPercentage('93.2') === 93.2, 'numeric sensor percentage is preserved');
  assert(normalizeClarityPercentage(100) === 100, '100 percent is valid');
  assert(normalizeClarityPercentage(null) === null, 'null clarity remains unavailable');
  for (const value of [undefined, '', 'invalid', -0.1, 100.1, Infinity]) {
    assert(normalizeClarityPercentage(value) === null, `${String(value)} must be unavailable`);
  }
  assert(
    normalizeClarityPercentage({ clarity_percentage: 93.2 } as unknown) === null,
    'the validator accepts a value, not a reading object',
  );
});
