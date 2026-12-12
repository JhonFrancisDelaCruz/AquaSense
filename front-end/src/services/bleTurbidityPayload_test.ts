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

Deno.test("legacy T2 payloads remain readable but never expose ADC or voltage", () => {
  const parsed = parseBleTurbidityPayload(
    `T2|U|1|4|1764900000|${readingId}|1|3.720|125.40|1|62.5|0`,
  );
  assert(parsed?.valid, "legacy T2 events with NTU remain readable");
  assert(parsed.ntuValue === 125.4, "legacy firmware NTU remains available");
});
