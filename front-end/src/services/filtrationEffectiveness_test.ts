import { compareFiltrationReadings, formatSignedValue } from './filtrationEffectiveness.js';

Deno.test('calculates NTU reduction and clarity point change from saved values', () => {
  const result = compareFiltrationReadings(
    { ntu_value: 100, clarity_percentage: 40 },
    { ntu_value: 60, clarity_percentage: 55 },
  );
  if (result.ntuReduction !== 40) throw new Error('Expected 40% NTU reduction.');
  if (result.clarityChange !== 15) throw new Error('Expected 15 clarity points.');
});

Deno.test('does not calculate NTU reduction from a zero baseline', () => {
  const result = compareFiltrationReadings(
    { ntu_value: 0, clarity_percentage: null },
    { ntu_value: 10, clarity_percentage: 50 },
  );
  if (result.ntuReduction !== null) throw new Error('Expected unavailable NTU reduction.');
  if (result.clarityChange !== null) throw new Error('Expected unavailable clarity change.');
});

Deno.test('formats negative changes clearly', () => {
  if (formatSignedValue(-12.34, '%') !== '-12.3%') throw new Error('Expected negative percentage.');
});
