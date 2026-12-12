export type NtuMeasurement = {
  ntuValue: number;
};

function isValidNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === "number"
    && Number.isFinite(value)
    && value >= min
    && value <= max;
}

// Accept the numeric NTU calculated by the ESP32. The backend never converts sensor data.
export function parseNtuMeasurement(ntu: unknown): NtuMeasurement | null {
  if (!isValidNumber(ntu, 0, 3000)) return null;
  return { ntuValue: ntu };
}
