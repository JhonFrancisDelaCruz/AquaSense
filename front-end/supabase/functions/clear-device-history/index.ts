import { createClient } from "npm:@supabase/supabase-js@2";

const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

const authClient = createClient(supabaseUrl, anonKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const adminClient = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, x-client-info, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function respond(body: unknown, status = 200) {
  return Response.json(body, { status, headers: corsHeaders });
}

async function authenticate(request: Request) {
  const match = /^Bearer\s+(.+)$/i.exec(
    request.headers.get("authorization") || "",
  );
  if (!match) return null;
  const { data, error } = await authClient.auth.getUser(match[1]);
  if (error) {
    if (error.status === 401) return null;
    throw error;
  }
  return data.user || null;
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond({ error: "History clearing is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch {
    return respond({ error: "User authentication could not be verified" }, 503);
  }
  if (!user) {
    return respond({ error: "A valid authenticated session is required" }, 401);
  }
  if (!user.email_confirmed_at) {
    return respond({ error: "Verify your email before clearing device history" }, 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  const input = body && typeof body === "object"
    ? body as Record<string, unknown>
    : {};
  const deviceId = typeof input.deviceId === "string"
    ? input.deviceId.trim().toLowerCase()
    : "";
  if (!UUID_RE.test(deviceId)) {
    return respond({ error: "A valid device ID is required" }, 400);
  }

  try {
    const { data: assignment, error: assignmentError } = await adminClient
      .from("aquasense_device_owners")
      .select("device_id")
      .eq("device_id", deviceId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (assignmentError) throw assignmentError;
    if (!assignment) {
      return respond({ error: "Only the device owner can clear its history" }, 403);
    }

    const { count, error: deleteError } = await adminClient
      .from("sensor_readings")
      .delete({ count: "exact" })
      .eq("device_id", deviceId);
    if (deleteError) throw deleteError;

    return respond({ success: true, deletedCount: count || 0 });
  } catch {
    return respond({ error: "Sensor history could not be cleared" }, 500);
  }
});
