import { createClient } from "@supabase/supabase-js";
import { parseNtuMeasurement } from "../_shared/ntuMeasurement.ts";
import { resolveMqttDevice, UUID_V4_RE } from "./mqttValidation.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false, autoRefreshToken: false } },
);

const expectedHookSecret = Deno.env.get("EMQX_WEBHOOK_SECRET") || "";
const ISO_TIMESTAMP_RE =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/;

function equalSecret(a: string, b: string) {
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function respond(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

Deno.serve(async (request) => {
  if (request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }

  if (!expectedHookSecret) {
    console.error("[MQTT] Webhook rejected: EMQX_WEBHOOK_SECRET is not configured in Edge Function secrets.");
    return respond({ error: "Unauthorized webhook" }, 401);
  }

  const providedHookSecret = request.headers.get("x-emqx-webhook-secret") || "";
  if (!providedHookSecret) {
    console.error("[MQTT] Webhook rejected: x-emqx-webhook-secret header is missing.");
    return respond({ error: "Unauthorized webhook" }, 401);
  }
  if (!equalSecret(providedHookSecret, expectedHookSecret)) {
    console.error("[MQTT] Webhook rejected: shared secret does not match.");
    return respond({ error: "Unauthorized webhook" }, 401);
  }

  try {
    // EMQX can render an absent rule-template field as the bare token
    // "undefined", which is not valid JSON. Normalize only bare JSON values
    // before parsing; quoted text and numeric values remain untouched.
    const rawEnvelope = await request.text();
    let envelope: any;
    try {
      envelope = JSON.parse(rawEnvelope);
    } catch (parseError) {
      const normalizedEnvelope = rawEnvelope.replace(
        /(:\s*)undefined(?=\s*[,}])/g,
        "$1null",
      );
      try {
        envelope = JSON.parse(normalizedEnvelope);
      } catch {
        throw parseError;
      }
    }

    const body = typeof envelope?.payload === "string"
      ? JSON.parse(envelope.payload.replace(/(:\s*)undefined(?=\s*[,}])/g, "$1null"))
      : envelope?.payload;

    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return respond({ error: "Invalid MQTT payload" }, 400);
    }

    const status = body.water_status;
    const measurement = parseNtuMeasurement(body.ntu_value);
    const mqttUsername = envelope?.username;
    const bodyDeviceId = body.device_id;
    const readingId = body.reading_id;
    const timestamp = body.timestamp ?? body.recorded_at;

    if (
      typeof envelope?.topic !== "string" ||
      typeof mqttUsername !== "string" ||
      !mqttUsername.length ||
      !UUID_V4_RE.test(bodyDeviceId || "") ||
      !UUID_V4_RE.test(readingId || "") ||
      !["Good", "Warning", "Poor", "Uncalibrated"].includes(status) ||
      typeof timestamp !== "string" ||
      !ISO_TIMESTAMP_RE.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp)) ||
      measurement === null
    ) {
      return respond({ error: "Invalid MQTT sensor event" }, 400);
    }

    const { data: binding, error: bindingError } = await supabase
      .from("aquasense_mqtt_device_bindings")
      .select("device_id,mqtt_topic,enabled,revoked_at")
      .eq("mqtt_username", mqttUsername)
      .maybeSingle();
    if (bindingError) throw bindingError;

    let device = null;
    if (binding?.device_id) {
      const { data: deviceRow, error: deviceError } = await supabase
        .from("devices")
        .select("id,is_active")
        .eq("id", binding.device_id)
        .maybeSingle();
      if (deviceError) throw deviceError;
      device = deviceRow;
    }

    const identity = resolveMqttDevice(
      envelope.topic,
      mqttUsername,
      bodyDeviceId,
      binding,
      device,
    );
    if (!identity.deviceId) {
      console.error("[MQTT] Device identity rejected:", identity.error || "MQTT identity rejected");
      return respond(
        { error: identity.error || "MQTT identity rejected" },
        401,
      );
    }
    const deviceId = identity.deviceId;

    // Preserve the existing production reading_id requirement.
    // Both identifiers use the same UUID for this sensor event.
    const { data: inserted, error: insertError } = await supabase
      .from("sensor_readings")
      .upsert(
        {
          reading_id: readingId,
          device_reading_id: readingId,
          data_source: "physical_sensor",
          device_id: deviceId,
          ntu_value: measurement.ntuValue,
          water_status: status,
          created_at: timestamp,
        },
        {
          onConflict: "device_id,device_reading_id",
          ignoreDuplicates: true,
        },
      )
      .select("id")
      .maybeSingle();

    if (insertError) throw insertError;

    const { error: onlineError } = await supabase
      .from("devices")
      .update({
        is_online: true,
        last_seen: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (onlineError) throw onlineError;

    // Create an alert only for a newly inserted Warning or Poor reading.
    if (inserted && (status === "Warning" || status === "Poor")) {
      const { data: previous, error: previousError } = await supabase
        .from("sensor_readings")
        .select("water_status")
        .eq("device_id", deviceId)
        .eq("data_source", "physical_sensor")
        .lt("created_at", timestamp)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (previousError) throw previousError;

      if (!previous || previous.water_status !== status) {
        const { error: alertError } = await supabase
          .from("alerts")
          .upsert(
            {
              device_reading_id: readingId,
              data_source: "physical_sensor",
              device_id: deviceId,
              message: status === "Poor"
                ? "Turbidity reached the poor water quality range. Check the water and filter."
                : "Turbidity reached the warning range. Monitor the filter and water quality.",
              severity: status.toLowerCase(),
              is_read: false,
            },
            {
              onConflict: "device_id,device_reading_id",
              ignoreDuplicates: true,
            },
          );

        if (alertError) throw alertError;
      }
    }

    return respond({
      success: true,
      duplicate: !inserted,
    });
  } catch (error) {
    console.error("MQTT ingest failed", error);
    return respond(
      { error: "Could not store sensor event" },
      500,
    );
  }
});
