import { parseBleTurbidityPayload } from "./bleTurbidityPayload.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const readingId = "c0894a42-4674-4a2d-b6ad-85d33db7fe39";

Deno.test("T3 BLE payload carries only firmware-calculated NTU", () => {
  const parsed = parseBleTurbidityPayload(
    `T3|U|1|1764900000|${readingId}|1|125.40`,
  );
  assert(parsed?.valid, "valid T3 NTU events should be accepted");
  assert(parsed.ntuValue === 125.4, "firmware NTU is preserved exactly");
  assert(parsed.readingId === readingId && parsed.persist, "reading identity and persist flag are preserved");
});

Deno.test("T3 rejects missing, malformed, and out-of-range NTU values", () => {
  for (const value of ["null", "NaN", "-1", "3001", "bad"]) {
    assert(
      parseBleTurbidityPayload(`T3|U|1|1764900000|${readingId}|1|${value}`) === null,
      `invalid NTU ${value} must be rejected`,
    );
  }
});

Deno.test("legacy ADC-based BLE payloads are rejected", () => {
  const legacy = parseBleTurbidityPayload(
    `T2|U|1|4|1764900000|${readingId}|1|3.720|125.40|1|62.5|0`,
  );
  assert(legacy === null, "legacy payloads with ADC/voltage fields must not enter NTU monitoring");
});

Deno.test("T4 accepts the compact NTU-only protocol", () => {
  const parsed = parseBleTurbidityPayload(
    `T4|G|1|1764900000|${readingId}|1|85.25`,
  );
  assert(parsed?.valid && parsed.ntuValue === 85.25, "T4 reports NTU without clarity or ADC fields");
});
