import { createClient } from "npm:@supabase/supabase-js@2";
function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function isExistingDeviceOwner(ownerUserId: unknown, authenticatedUserId: unknown): boolean {
  return typeof ownerUserId === "string" &&
    typeof authenticatedUserId === "string" &&
    ownerUserId.toLowerCase() === authenticatedUserId.toLowerCase();
}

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

function isUuidV4(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
      .test(value);
}

async function sha256Hex(value: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(
    new Uint8Array(digest),
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
}

async function requireEnrollmentOperator(userId: string) {
  const { data: operator, error } = await adminClient
    .from("aquasense_enrollment_operators")
    .select("enabled")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (operator?.enabled !== true) {
    return respond(
      { error: "Trusted enrollment-operator access is required" },
      403,
    );
  }
  return null;
}

async function provisionNewDevice(
  userId: string,
  deviceIdValue: unknown,
  deviceName: string,
) {
  const operatorDenied = await requireEnrollmentOperator(userId);
  if (operatorDenied) return operatorDenied;

  const deviceId = typeof deviceIdValue === "string"
    ? deviceIdValue.toLowerCase()
    : crypto.randomUUID();
  if (!isUuidV4(deviceId)) {
    return respond({ error: "A valid UUIDv4 device ID is required" }, 400);
  }

  const { data: existingDevice, error: existingDeviceError } = await adminClient
    .from("devices")
    .select("id")
    .eq("id", deviceId)
    .maybeSingle();
  if (existingDeviceError) throw existingDeviceError;
  if (existingDevice) {
    return respond(
      { error: "That device identity is already provisioned" },
      409,
    );
  }

  const { data: existingSession, error: existingSessionError } =
    await adminClient
      .from("aquasense_device_provisioning_sessions")
      .select("confirmed_at")
      .eq("device_id", deviceId)
      .maybeSingle();
  if (existingSessionError) throw existingSessionError;
  if (existingSession) {
    return respond(
      { error: "A provisioning session already exists for this device" },
      409,
    );
  }

  const secretBytes = crypto.getRandomValues(new Uint8Array(32));
  const deviceSecret = Array.from(
    secretBytes,
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const deviceKeyHash = await sha256Hex(deviceSecret);
  const claimBytes = crypto.getRandomValues(new Uint8Array(32));
  const claimToken = Array.from(
    claimBytes,
    (byte) => byte.toString(16).padStart(2, "0"),
  ).join("");
  const claimTokenHash = await sha256Hex(claimToken);
  const claimExpiresAt = new Date(
    Date.now() + 30 * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { error: sessionError } = await adminClient
    .from("aquasense_device_provisioning_sessions")
    .insert({
      device_id: deviceId,
      device_name: deviceName,
      device_key_hash: deviceKeyHash,
      claim_token_hash: claimTokenHash,
      claim_expires_at: claimExpiresAt,
      enrolled_by: userId,
      expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
      confirmed_at: null,
    });
  if (sessionError) {
    if (sessionError.code === "23505") {
      return respond(
        { error: "That device identity is already registered or provisioned" },
        409,
      );
    }
    throw sessionError;
  }

  return respond({
    device_id: deviceId,
    device_name: deviceName,
    device_secret: deviceSecret,
    qr_claim_token: claimToken,
    qr_payload: `aquasense://device/v1/${deviceId}?claim=${claimToken}`,
  }, 201);
}

async function registerExistingOwnedDevice(
  deviceId: string,
  deviceName: string,
  userId: string,
) {
  const { data: device, error: deviceError } = await adminClient
    .from("devices")
    .select("id,device_name,is_active")
    .eq("id", deviceId)
    .maybeSingle();
  if (deviceError) throw deviceError;
  if (!device) {
    return respond({ error: "The existing device was not found" }, 404);
  }
  if (device.is_active !== true) {
    return respond({ error: "The existing device is inactive" }, 409);
  }

  const { data: owner, error: ownerError } = await adminClient
    .from("aquasense_device_owners")
    .select("user_id")
    .eq("device_id", deviceId)
    .maybeSingle();
  if (ownerError) throw ownerError;
  if (!isExistingDeviceOwner(owner?.user_id, userId)) {
    return respond(
      { error: "The device Owner assignment is unavailable" },
      403,
    );
  }

  let registeredName = device.device_name;
  if (registeredName !== deviceName) {
    const { data: renamed, error: renameError } = await adminClient
      .from("devices")
      .update({ device_name: deviceName })
      .eq("id", deviceId)
      .eq("is_active", true)
      .select("device_name")
      .maybeSingle();
    if (renameError) throw renameError;
    if (!renamed) {
      return respond({
        error: "The device became unavailable during registration",
      }, 409);
    }
    registeredName = renamed.device_name;
  }

  return respond({
    device_id: deviceId,
    device_name: registeredName,
    role: "owner",
  });
}

Deno.serve(async (request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (request.method !== "POST") {
    return respond({ error: "Method not allowed" }, 405);
  }
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return respond({ error: "Device enrollment is not configured" }, 503);
  }

  let user;
  try {
    user = await authenticate(request);
  } catch (error) {
    console.error("Enrollment operator authentication failed", error);
    return respond({ error: "Enrollment access could not be verified" }, 503);
  }
  if (!user) {
    return respond({ error: "A valid authenticated session is required" }, 401);
  }
  if (!user.email_confirmed_at) {
    return respond(
      { error: "Verify your email before registering a device" },
      403,
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return respond({ error: "Invalid JSON request body" }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return respond({ error: "Invalid enrollment request" }, 400);
  }

  const input = body as Record<string, unknown>;
  if (
    "role" in input || "user_id" in input ||
    "service_role_key" in input
  ) {
    return respond(
      { error: "Roles and service credentials are not accepted" },
      400,
    );
  }
  if ("device_secret" in input) {
    return respond({
      error: "The trusted enrollment process must generate the device secret",
    }, 400);
  }
  const action = typeof input.action === "string" ? input.action : "";
  const deviceName = typeof input.device_name === "string"
    ? input.device_name.trim()
    : "";
  if (action === "issue_qr_claim") {
    const deviceId = typeof input.device_id === "string"
      ? input.device_id.toLowerCase()
      : "";
    if (!isUuidV4(deviceId)) {
      return respond({ error: "A valid device ID is required" }, 400);
    }
    const operatorDenied = await requireEnrollmentOperator(user.id);
    if (operatorDenied) return operatorDenied;
    try {
      const { data: device, error: deviceError } = await adminClient
        .from("devices")
        .select("id,device_name,is_active")
        .eq("id", deviceId)
        .maybeSingle();
      if (deviceError) throw deviceError;
      if (!device || device.is_active !== true) {
        return respond({ error: "The device is missing or inactive" }, 404);
      }
      const { data: owner, error: ownerError } = await adminClient
        .from("aquasense_device_owners")
        .select("user_id")
        .eq("device_id", deviceId)
        .maybeSingle();
      if (ownerError) throw ownerError;
      if (owner?.user_id) {
        return respond({ error: "This device is already owned; a new QR claim cannot be issued." }, 409);
      }

      // The original plaintext token cannot be recovered from its stored hash.
      // Rotate it and return the new credential exactly once to the trusted operator.
      const tokenBytes = crypto.getRandomValues(new Uint8Array(32));
      const claimToken = Array.from(
        tokenBytes,
        (byte) => byte.toString(16).padStart(2, "0"),
      ).join("");
      const expiresAt = new Date(
        Date.now() + 30 * 24 * 60 * 60 * 1000,
      ).toISOString();
      const { error: tokenError } = await adminClient
        .from("aquasense_device_qr_claim_tokens")
        .upsert({
          device_id: deviceId,
          token_hash: await sha256Hex(claimToken),
          expires_at: expiresAt,
          attempt_count: 0,
          consumed_at: null,
        }, { onConflict: "device_id" });
      if (tokenError) throw tokenError;

      return respond({
        device_id: deviceId,
        device_name: device.device_name,
        qr_claim_token: claimToken,
        qr_payload: `aquasense://device/v1/${deviceId}?claim=${claimToken}`,
        expires_at: expiresAt,
      }, 200);
    } catch (error) {
      console.error("QR claim credential rotation failed", {
        code: error && typeof error === "object" && "code" in error
          ? error.code
          : undefined,
      });
      return respond({ error: "A new QR claim credential could not be issued" }, 500);
    }
  }
  if (action === "provision") {
    if (!deviceName || deviceName.length > 80) {
      return respond({ error: "A valid device name is required" }, 400);
    }
    try {
      return await provisionNewDevice(user.id, input.device_id, deviceName);
    } catch (error) {
      console.error("Device provisioning failed", {
        code: error && typeof error === "object" && "code" in error
          ? error.code
          : undefined,
      });
      return respond(
        { error: "Device provisioning could not be completed" },
        500,
      );
    }
  }
  if (action === "confirm_provisioning") {
    const deviceId = typeof input.device_id === "string"
      ? input.device_id.toLowerCase()
      : "";
    if (!isUuidV4(deviceId)) {
      return respond({ error: "A valid device ID is required" }, 400);
    }
    const operatorDenied = await requireEnrollmentOperator(user.id);
    if (operatorDenied) return operatorDenied;
    try {
      const { data, error } = await adminClient.rpc(
        "confirm_aquasense_device_provisioning",
        {
          p_device_id: deviceId,
          p_enrolled_by: user.id,
        },
      );
      if (error) {
        if (error.code === "23505") {
          return respond({ error: "The device is already provisioned" }, 409);
        }
        return respond({
          error:
            "The provisioning session is missing or could not be confirmed",
        }, 409);
      }
      if (typeof data !== "string" || data.toLowerCase() !== deviceId) {
        throw new Error("Provisioning confirmation did not match the device");
      }
      return respond({
        device_id: deviceId,
        status: "provisioned",
      }, 200);
    } catch (error) {
      console.error("Device provisioning confirmation failed", {
        code: error && typeof error === "object" && "code" in error
          ? error.code
          : undefined,
      });
      return respond(
        { error: "Device provisioning could not be confirmed" },
        500,
      );
    }
  }
  const hasDeviceKeyHash = Object.prototype.hasOwnProperty.call(
    input,
    "device_key_hash",
  );
  const deviceId = input.device_id === undefined && hasDeviceKeyHash
    ? crypto.randomUUID()
    : input.device_id;
  const deviceKeyHash = typeof input.device_key_hash === "string"
    ? input.device_key_hash.toLowerCase()
    : "";
  if (
    !isUuid(deviceId) || !deviceName || deviceName.length > 80 ||
    (hasDeviceKeyHash && !/^[0-9a-f]{64}$/.test(deviceKeyHash))
  ) {
    return respond({
      error: hasDeviceKeyHash
        ? "A valid device ID, name, and SHA-256 key hash are required"
        : "A valid existing device ID and name are required",
    }, 400);
  }

  try {
    if (!hasDeviceKeyHash) {
      return await registerExistingOwnedDevice(
        deviceId.toLowerCase(),
        deviceName,
        user.id,
      );
    }

    const { data: operator, error: operatorError } = await adminClient
      .from("aquasense_enrollment_operators")
      .select("enabled")
      .eq("user_id", user.id)
      .maybeSingle();
    if (operatorError) throw operatorError;
    if (operator?.enabled !== true) {
      return respond({
        error: "Trusted enrollment-operator access is required",
      }, 403);
    }

    const { data, error } = await adminClient.rpc("enroll_aquasense_device", {
      p_device_id: deviceId,
      p_device_name: deviceName,
      p_device_key_hash: deviceKeyHash,
      p_enrolled_by: user.id,
    });
    if (error) {
      if (error.code === "23505") {
        return respond(
          { error: "That device identity is already registered" },
          409,
        );
      }
      throw error;
    }
    if (
      typeof data !== "string" || data.toLowerCase() !== deviceId.toLowerCase()
    ) {
      throw new Error(
        "Enrollment result did not match the requested device identity",
      );
    }

    return respond({
      device_id: deviceId.toLowerCase(),
      qr_payload: deviceId.toLowerCase(),
    }, 201);
  } catch (error) {
    console.error("Device enrollment failed", {
      code: error && typeof error === "object" && "code" in error
        ? error.code
        : undefined,
    });
    return respond({ error: "Device enrollment could not be completed" }, 500);
  }
});
