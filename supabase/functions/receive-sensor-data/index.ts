
import { createClient } from "npm:@supabase/supabase-js@2";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
);

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-device-id, x-device-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function jsonResponse(data: object, status = 200) {
  return Response.json(data, { status, headers: corsHeaders });
}

async function hashSecret(secret: string): Promise<string> {
  const encoded = new TextEncoder().encode(secret.trim());
  const hash = await crypto.subtle.digest("SHA-256", encoded);

  return Array.from(new Uint8Array(hash))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed" }, 405);
  }

  try {
    // Read JSON body
    const rawBody = await req.text();
    let body;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON request body" }, 400);
    }

    // Support direct JSON and EMQX wrapped payload
    const data = body.payload ?? body;

    if (!data || typeof data !== "object" || Array.isArray(data)) {
      return jsonResponse({ error: "Invalid payload format" }, 400);
    }

    // Get device credentials
    const deviceId =
      req.headers.get("x-device-id")?.trim() || data.device_id;

    const deviceSecret = req.headers.get("x-device-secret")?.trim();

    if (!deviceId || !deviceSecret) {
      return jsonResponse({ error: "Missing device credentials" }, 401);
    }

    if (data.device_id && data.device_id !== deviceId) {
      return jsonResponse({ error: "Device ID mismatch" }, 401);
    }

    // Verify device
    const { data: device, error: deviceError } = await supabase
      .from("devices")
      .select("id, device_key_hash")
      .eq("id", deviceId)
      .maybeSingle();

    if (deviceError) {
      console.error("DEVICE LOOKUP ERROR:", deviceError);
      return jsonResponse({ error: "Unable to verify device" }, 500);
    }

    if (!device) {
      return jsonResponse({ error: "Device not found" }, 401);
    }

    const submittedHash = await hashSecret(deviceSecret);
    const storedHash = device.device_key_hash?.trim().toLowerCase();

    if (!storedHash || submittedHash !== storedHash) {
      return jsonResponse({ error: "Invalid device credentials" }, 401);
    }

    // Read sensor values
    const readingId = data.reading_id;
    const ntuValue = Number(data.ntu_value);
    const readingId = data.reading_id;
    const waterStatus = data.water_status;

    // Validate sensor values
    if (
      typeof readingId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(readingId) ||
      !Number.isFinite(ntuValue) ||
      ntuValue < 0 ||
      ntuValue > 3000 ||
      typeof waterStatus !== "string" ||
      !["Good", "Warning", "Poor", "Uncalibrated"].includes(waterStatus)
    ) {
      return jsonResponse({ error: "Invalid sensor data" }, 400);
    }

    // Insert reading; ignore duplicate reading IDs
    const { error: insertError } = await supabase
      .from("sensor_readings")
      .upsert(
        {
          device_reading_id: readingId,
          device_id: deviceId,
          data_source: 'physical_sensor',
          ntu_value: ntuValue,
          water_status: waterStatus,
        },
        {
          onConflict: 'device_id,device_reading_id',
          ignoreDuplicates: true,
        }
      );

    if (insertError) {
      console.error("SENSOR INSERT ERROR:", insertError);
      return jsonResponse({ error: "Failed to save sensor reading" }, 500);
    }

    // Update device status
    const { error: updateError } = await supabase
      .from("devices")
      .update({
        is_online: true,
        last_seen: new Date().toISOString(),
      })
      .eq("id", deviceId);

    if (updateError) {
      console.error("DEVICE UPDATE ERROR:", updateError);
      return jsonResponse({
        error: "Reading processed, but device status update failed",
      }, 500);
    }

    return jsonResponse({
      success: true,
      message: "Reading processed successfully",
    });

  } catch (error) {
    console.error("FUNCTION ERROR:", error);
    return jsonResponse({ error: "Internal server error" }, 500);
  }
});
