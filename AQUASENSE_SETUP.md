# AquaSense setup and deployment runbook

This runbook records the current setup and deployment state as of 2026-12-11.

- The linked production Supabase project was inspected directly.
- All 34 local migration filenames match the 34 recorded production migration versions; there are no local-only or remote-only migration versions.
- The sensor measurement columns, raw-ADC-preserving offline-sync RPC, owner-only claim/RLS changes, QR claim hardening, profile cleanup, and existing-device MQTT binding are applied.
- Active Edge Function versions: receive-sensor-data v16, receive-mqtt-sensor-data v4, and sync-offline-data v3. Other existing functions remain active at their previously deployed versions.
- Production currently has one device, one unexpired QR claim token, one enabled MQTT binding, zero owners, and zero sensor readings. The ownerless state is intentional until the customer account completes QR/PIN claim.
- New readings contain only the numeric NTU value calculated by ESP32 firmware. ADC and voltage are internal firmware values and are not transmitted or stored. App charts and history display the same `ntu_value` saved by Supabase.
- The app graph now plots the raw sensor signal using a minimum 400-count adaptive y-axis window; it labels the series generically as Signal, not ADC or NTU.
- The cycle authorization private signing key still requires a valid Supabase Edge Function secret. The previous ADMIN_SIGNING_KEY_INVALID error cannot be cleared by code deployment alone; follow the key setup section below.
- The Expo app has not yet been rebuilt, the firmware has not been compiled/flashed in this deployment session, and physical sensor calibration/E2E validation remain outstanding.

## Hardware requirements before wiring

- Board: ESP32-S3 N16R8. GPIO assignments below are provisional and must be checked against the exact carrier board.
- Sensor: DFRobot Gravity SEN0189 turbidity sensor module. It exposes analog AO and digital DO outputs; its potentiometer adjusts the digital comparator threshold rather than selecting which output is active. The configured divider is 10 kOhm and 5.1 kOhm in series from AO to GPIO4, with 20 kOhm from GPIO4 to GND, giving a sensor-output reconstruction multiplier of `(10 + 5.1 + 20) / 20 = 1.755`. At 4.5 V AO this presents about 2.56 V to GPIO4. Verify the installed resistors and measure GPIO4 input voltage before operation; the divider must keep it within ESP32-S3 limits. ADC attenuation and rail detection are not overvoltage protection.
- OLED: 0.96-inch I2C display; address 0x3C is provisional. Confirm voltage compatibility, address and wiring.
- RGB: GPIO5/6/7 are provisional. Confirm whether the LED is common-anode or common-cathode and use appropriate current limiting.

Current provisional map in `Aquasense_ESP32/config.h`: sensor ADC GPIO4, OLED SDA GPIO8/SCL GPIO9, RGB red/green/blue GPIO5/6/7. Do not treat this as a verified board wiring diagram.

### Trusted ESP32 provisioning

Provisioning must create the Supabase inventory record before customer registration. Use the trusted script in `front-end/scripts/provision-aquasense-device.ps1`.

It requires:

- An authenticated trusted-operator Supabase access token.
- The ESP32 connected to the computer through USB serial.
- The ESP32 flashed with the current firmware.
- The correct COM port.
- A device name and, for an existing ESP32, its exact firmware UUID.

The script calls `enroll-device` with `action=provision`. The Edge Function:

- Generates a cryptographically secure permanent device secret.
- Stores only the SHA-256 hash in `public.devices.device_key_hash`.
- Creates an active ownerless device record.
- Returns the plaintext secret and QR payload once to the trusted local process.
- Never places the permanent secret in the QR payload or app JavaScript.

Example command:

```powershell
cd C:\AquaSense\front-end
powershell -ExecutionPolicy Bypass -File .\scripts\provision-aquasense-device.ps1 `
  -ComPort COM5 `
  -DeviceName "AquaSense ESP32" `
  -DeviceId "4427891b-7a76-4512-b797-d158d8c4e619"
```

The script does not print the plaintext secret. It writes `PROVISION|UUID|SECRET` to the ESP32 serial connection and waits for `PROVISION_OK|UUID`. The ESP32 stores the UUID and secret in the `aquasense` Preferences namespace.

Do not rerun provisioning against an already-registered device unless a credential rotation procedure is deliberately approved. The trusted script refuses duplicate device IDs because the enrollment RPC cannot replace an existing record.

Generate the QR only from the exact returned `qr_payload`. Current registration uses a one-time claim token; do not construct a QR payload from a device UUID alone or include the permanent device secret.

### Sensor output mode

The SEN0189 provides AO and DO outputs at the same time; the potentiometer sets the DO threshold and is not an analog/digital mode switch. This firmware reads only AO on GPIO4 and reports `mode: "analog"`; it does not pretend that AO is DO or read GPIO4 digitally. The existing BLE mode characteristic remains for compatibility and reports `M|A`; unsupported `MODE|D` requests are rejected. The app never infers digital state from ADC values. Digital monitoring would require wiring DO to a separate, voltage-safe ESP32-S3 input and a documented protocol extension.

New firmware readings carry raw ADC, `sensor_voltage`, nullable `ntu_value`, `ntu_calibrated`, and a separate `clarity_percentage`. The raw ADC count is retained in the database legacy `turbidity_value` column; it is never interpreted as NTU. NTU is unavailable by default until the conversion has been validated against known NTU reference solutions. The app does not convert ADC or voltage to NTU or convert historical ADC-only readings. The app does not infer a digital state from the analog output; this firmware does not publish a `digitalState`.

## Firmware setup and build

Install Arduino CLI and the Espressif Arduino core. This firmware uses the Arduino-ESP32 4.0 BLE API; compile against the pinned core version. From the repository root in PowerShell:

```powershell
arduino-cli core update-index --additional-urls https://espressif.github.io/arduino-esp32/package_esp32_index.json
arduino-cli core install esp32:esp32@4.0.0
arduino-cli lib install "Adafruit GFX Library"
arduino-cli lib install "Adafruit SSD1306"
arduino-cli lib install "PubSubClient"
Copy-Item Aquasense_ESP32/secrets.h.example Aquasense_ESP32/secrets.h
Copy-Item Aquasense_ESP32/mqtt_secrets.h.example Aquasense_ESP32/mqtt_secrets.h
```

Fill the ignored local `Aquasense_ESP32/secrets.h` with the Supabase Function URL, public/publishable anon key, registered device UUID and device secret. Fill `mqtt_secrets.h` (from the checked-in placeholder template) with a dedicated EMQX publisher username/password and the CA certificate downloaded from this EMQX deployment's Overview page. Keep both local files out of source control and logs. The service-role key belongs only in Supabase-managed function secrets; it must never be put in firmware or the Expo app. The tracked device-secret example is now a placeholder; rotate the device secret if the previously tracked value was ever valid, because removing it from the current file does not erase Git history.

Secure BLE operation authorization needs a matching P-256 key pair. The private PKCS#8 PEM is used only by the authorize-ble-admin Edge Function as AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY. Its 128-character hexadecimal public point (x || y) must be set as AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX in the Supabase Edge Function secrets and in the ignored local firmware Aquasense_ESP32/secrets.h. The manage-filtration-cycle function verifies certificates using the same public hex. The Admin label is retained in internal protocol/function names; app authorization is Owner-only. Never put the private key in firmware, the app, or source control. If the private PEM is invalid or the public keys do not match, protected cycle operations fail closed.

If the existing private key is invalid and you intentionally need to rotate it, generate a matching pair locally from front-end:

    Set-Location C:\AquaSense\front-end
    node .\scripts\generate-admin-signing-key.mjs

The script writes the private PEM and public hex to the ignored front-end/.secrets/ folder without printing the private key. Copy the full PEM into Supabase Dashboard → Edge Functions → Secrets as AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY. Copy the 128-character public hex into AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX in Supabase secrets and into the AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX macro in the local ignored Aquasense_ESP32/secrets.h. Keep the pair together; do not regenerate only one side. After changing the key, rebuild and flash the firmware so it verifies certificates using the matching public key. Re-enroll the Owner BLE authorization key after the account claims the device.

GPIO4, OLED GPIO8/9, and RGB GPIO5/6/7 remain unchanged. Wi-Fi credentials are provisioned over BLE and stored in Preferences; no test SSID/password is compiled into `config.h`. `analogReadMilliVolts()` supplies the ESP32-S3 calibrated millivolt reading at GPIO4; firmware multiplies that ADC-pin voltage by 1.755 once to reconstruct SEN0189 AO voltage. Verify the installed 10 kOhm + 5.1 kOhm/20 kOhm divider and confirm the GPIO4 voltage stays within ESP32-S3 limits before operation.

The configured FQBN for an ESP32-S3 N16R8 with 16 MB flash, OPI PSRAM and the built-in `huge_app` partition is:

```powershell
$board = 'esp32:esp32:esp32s3:FlashSize=16M,PSRAM=opi,PartitionScheme=huge_app'
arduino-cli compile --fqbn $board Aquasense_ESP32
arduino-cli upload --fqbn $board --port COMx Aquasense_ESP32
arduino-cli monitor --port COMx --config baudrate=115200
```

Replace `COMx` with the actual port. The sketch calls `LittleFS.begin(false)` so a mount failure does not format storage. `Aquasense_ESP32/partitions.csv` exists in the repository, but the FQBN above explicitly selects the core's built-in `huge_app` scheme rather than that CSV; confirm the selected partition has a LittleFS-compatible SPIFFS data partition before flashing. This partition choice does not provide an OTA slot.

Firmware configures 12-bit reads and `ADC_11db`, gathers 50 paired raw-count/calibrated-millivolt samples at 5 ms intervals, sorts by raw ADC count, drops 10 values at each extreme, and averages the middle 30. Raw ADC is retained for diagnostics; the reconstructed voltage and NTU are derived from the filtered samples. Rail and 200-count spread checks are provisional fault checks and need physical validation.

The RGB mapping is green/amber/red for configured Good/Warning/Poor, blue for invalid or uncalibrated readings, and cyan while BLE Wi-Fi provisioning is active. Wi-Fi/MQTT/BLE link state is also visible on the OLED, so a link condition does not override the sensor-status LED.

### NTU calibration

`TURBIDITY_V_CLEAR_VOLTS` in `Aquasense_ESP32/config.h` is the existing clean-water sensor-voltage reference (currently 3.72 V); it is not, by itself, an NTU calibration. The legacy polynomial defaults (`A=-1120.4`, `B=5742.3`, `C=-4352.9`, reference 4.20 V) have not been verified using known-NTU standards. `TURBIDITY_NTU_CALIBRATED` therefore defaults to `0`; the firmware sends `ntu_value: null` and `ntu_calibrated: false`, and the server also refuses to treat a device-supplied calibration flag as proof.

The legacy conversion shifts the filtered sensor voltage by `(4.20 - TURBIDITY_V_CLEAR_VOLTS)` before applying the polynomial. It clamps adjusted voltages at or below 2.563 V to 3000 and at or above 4.20 V to 0; the polynomial itself is used only between those limits. Outputs such as approximately 50 or 500 from this curve are formula results, not verified NTU measurements. No coefficients or clean/muddy targets should be inferred from those display values.

To establish NTU calibration, measure stable sensor voltages for multiple known NTU reference solutions spanning the intended range, including a clean/zero reference, and retain the reference values, repeats, and measurement conditions. Fit and review the conversion against those measurements before explicitly enabling the firmware flag and server approval gate. Do not change the existing wiring, divider multiplier, 3.72 V reference, or coefficients without measured evidence.

The app does not perform the NTU conversion. New database rows store the raw 12-bit ADC count in turbidity_value and store sensor_voltage, nullable ntu_value, ntu_calibrated, and clarity_percentage separately. The offline-sync RPC validates and preserves the raw ADC count. Historical ADC rows are retained and are never backfilled as NTU. These schema changes are already applied to production and match the local migration history.

The BLE service and characteristic UUIDs are centralized in `config.h` and match `front-end/src/services/provisioning.js`. Wi-Fi credentials, clock updates, and filtration-cycle commands require a bonded LE Secure Connections pairing with MITM/passkey protection plus a valid signed device authorization. The device displays a newly generated passkey on its OLED during pairing; do not log or reuse it. Authorization packets are transferred in MTU-sized chunks. Credentials are never sent back in notifications. `TIME|<epoch>`, `CYCLE|<action>|<cycleId>|<operationId>`, and the `T|...` / `C|...` notification field positions remain unchanged. `ADMIN_CLEAR` is a connection-scoped internal command that clears that phone's temporary device authorization without interrupting read-only monitoring. Read-only monitoring and `PING` remain available without an authorization certificate. While connected, the Expo app sends `PING` every 15 seconds and displays the returned Wi-Fi/MQTT state; BLE readings and cycle payloads are unchanged.

## App setup and checks

Use Node.js/npm compatible with the lockfile and install from `front-end`:

```powershell
Set-Location front-end
npm.cmd ci
Copy-Item .env.example .env
```

Set the Supabase settings and the EMQX WebSocket URL/credentials from `.env.example` in the ignored local `.env`. The EMQX account must be a dedicated read-only subscriber authorized only for the selected device's topic. `EXPO_PUBLIC_*` values are compiled into the app and can be extracted; never put a publisher password, device secret, or service-role key there. AquaSense requires a signed-in account; accounts may use Monitoring, History, Alerts, and Settings before registering a device. Device readings and management remain unavailable until the authenticated Owner registers a device. Native auth sessions are stored with SecureStore. The web build currently uses `sessionStorage`, so its session does not persist after the browser session ends.

```powershell
npm.cmd run lint
npx.cmd tsc --noEmit
npx.cmd expo-doctor
npx.cmd expo run:android
```

BLE provisioning requires a native development build with the Android BLE permissions and native module; Expo Go is not sufficient. Connect the ESP32 and Android device, grant Bluetooth/nearby-device permissions, choose a Wi-Fi network, and confirm provisioning succeeds. The device reports success only after Wi-Fi connects, system time is synchronized, and the configured Supabase host passes TLS verification.

### MQTT and historical storage

The ESP32 publishes to the existing device-scoped MQTT/TLS topic (`8883`) with a UUIDv4 reading ID, timestamp, `valid`, `mode: "analog"`, `sensor_voltage`, nullable `ntu_value`, `ntu_calibrated`, separate `clarity_percentage`, and water status. New MQTT payloads send raw ADC as a separate `raw_adc` field, not as a calibrated NTU measurement; the ingestion function stores that count in the legacy `turbidity_value` column. The topic format is `aquasense/devices/{device_uuid}/turbidity`. The app subscribes over secure WebSockets (`8084/mqtt`) and must subscribe only to topics authorized for its selected and assigned devices. The LittleFS queue stores timestamped records and retries them after MQTT reconnects; malformed/incomplete files are moved to `/queue/corrupt` rather than published. Legacy queue records from earlier firmware may be quarantined because their fields do not establish the current validity/mode contract; do not relabel old values as ADC counts because earlier firmware may have stored millivolts. Inspect quarantined records manually if recovery is needed. MQTT QoS is currently 0 in PubSubClient, so a successful publish confirms a broker write, not that the HTTP Action/Edge Function committed the row. The Supabase unique `(device_id, device_reading_id)` key makes retries idempotent, but the EMQX integration should be monitored for downstream delivery failures. MQTT.js is supported by React Native; this application still needs a development build because its BLE provisioning module uses native code.

In the EMQX Serverless console:

1. Create separate device-publisher and app-subscriber MQTT users. Each publisher identity must be added to `aquasense_mqtt_device_bindings` with exactly one UUID and the matching `aquasense/devices/{device_uuid}/turbidity` topic. Add broker authorization rules allowing that publisher to publish only its matching device topic and a read-only app subscriber to subscribe only to its assigned device topics. Deny publish/subscribe actions outside approved topics and add a final deny-all rule. Serverless deployments use built-in authorization; custom external authorization is not supported.
2. Create an HTTP Server data integration connector targeting `https://ljpfhypcsdvodiwuxkmy.supabase.co/functions/v1/receive-mqtt-sensor-data`. Configure header `x-emqx-webhook-secret` with the same high-entropy value stored as the Supabase Function secret `EMQX_WEBHOOK_SECRET`.
3. Create one or more rules for `aquasense/devices/+/turbidity` and add the HTTP action. Send JSON body `{"topic":"${topic}","username":"${username}","payload":${payload}}`. The function verifies the webhook secret, resolves the publisher username to exactly one enabled, non-revoked MQTT binding and active device, requires the topic and payload device UUID to match the binding, validates reading fields, then writes idempotently to Supabase with `data_source = 'physical_sensor'`. The existing shared `aquasense/turbidity` topic is legacy and is not accepted after this migration.
4. After applying the multi-device authorization migration, bind each broker publisher username to its registered device in `aquasense_mqtt_device_bindings` through a trusted administrative session. The MQTT ingestion function checks the publisher username and payload device ID against this server-managed mapping. Keep `EMQX_WEBHOOK_SECRET` and `SUPABASE_SERVICE_ROLE_KEY` only in Supabase-managed secrets. The mobile MQTT username/password are read-only and public-bundle credentials; use the EMQX topic rules to limit their permissions.

### Owner accounts, device registration, and recovery

The landing page offers **Register Device** and **Login**. Register Device creates a Supabase Auth account with required full name, email, and password; it does not start Bluetooth discovery or require a device. Profile rows are private to the matching authenticated user.

After login, an account without a device opens Monitoring's no-device state and can still use account, appearance, and notification settings. Device registration is available from Monitoring and Settings. The registration screen supports scanning a printed one-time claim-token QR label or discovering and registering the device without a QR label. Use the provisioning service's returned QR payload; do not generate a claim QR from a public Device ID alone. The app can export the returned claim payload as a PNG or print it. A QR token is single-use, and neither it nor a Device ID replaces the authenticated ownership checks.

Before a claim, the app requires a confirmed email, verifies the ESP32's identity and physical BLE pairing, and calls the server-side claim flow. The claim is atomic and refuses an already-owned device; discovery or a client-supplied Owner value does not grant ownership. Each account is limited to one device by `20261211102333_one_device_per_owner.sql`; its preconditions stop the migration if an account has multiple Owner assignments or legacy non-Owner access rows exist, so those records require human review rather than automatic deletion or reassignment. The authenticated Owner alone can read device data or manage the device. Sign-out/account changes clear active in-memory device scope; the server still verifies every device assignment.

The generated QR preview and PNG export/printing use Expo modules. Rebuild the custom development client after installing these native modules before testing the updated registration screen.

The app preserves the existing LE Secure Connections passkey flow: the ESP32 displays a temporary passkey on its OLED and Android's secure Bluetooth prompt collects it. The app does not ask for a separate PIN or trust an app-generated code. Existing signed BLE authorization for protected operations remains an internal device protocol, not an Admin/Viewer account or member-management feature.

Password recovery uses Supabase Auth's one-time six-digit recovery OTP: `resetPasswordForEmail()` requests it, `verifyOtp()` verifies it with `type: 'recovery'`, and `updateUser()` sets the new password. The local Supabase config retains a 10-minute OTP expiry, six-digit code, 60-second resend interval, and existing rate limits. The local recovery template uses Supabase's `{{ .Token }}` variable; its subject is **AquaSense – Password Reset Code**. Branded local templates are also configured for account confirmation and email change. These local templates do not automatically update a hosted project's Dashboard settings.

Before using branded Auth email in the hosted project, copy the HTML from `front-end/supabase/templates/recovery.html`, `confirmation.html`, and `email_change.html` into **Supabase Dashboard → Authentication → Email Templates**, with the matching subjects configured in `front-end/supabase/config.toml`. Keep the confirmation and email-change templates' `{{ .ConfirmationURL }}` links intact and the recovery template's `{{ .Token }}` value intact. Do not change the OTP expiry or verification flow as part of email branding.

No custom SMTP host, credentials, or sender identity are configured in the local Supabase config. The desired sender is **AquaSense** from `noreply@yourdomain.com`, which is only a placeholder until you own and verify the domain and sender address. In **Supabase Dashboard → Authentication → SMTP Settings**, select a supported transactional SMTP provider, configure the provider's host, port, username, and password there, and set sender name to `AquaSense` and sender address to your verified address. Publish the provider-required SPF, DKIM, and DMARC DNS records. Keep SMTP credentials only in Supabase-managed settings; never put them in the mobile app or source control. Supabase's default sender is restricted and rate-limited for testing, not production delivery. Send and verify a recovery email before considering the sender configured. Add the exact native and Expo web callback URLs to Supabase's allowed redirect list. Never log or persist recovery codes.

The owner-only claim and RLS changes are in `20261211102321_owner_only_claims_and_rls.sql`; the one-device-per-account constraint is in `20261211102333_one_device_per_owner.sql`. These migrations are already applied in production. The separate earlier one-time reset migration remains in the historical migration chain; do not replay migrations against a populated database or manually alter migration history.

The `sync-offline-data` Edge Function requires `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`; local `supabase functions serve` can use `supabase/functions/.env.example` with the project's anon key and service-role key. Keep the service-role key only in the ignored local Edge environment or Supabase-managed secrets, never in the app or firmware.

Manual filtration-cycle changes require a nearby ESP32 BLE connection. The app sends an encrypted GATT command; the ESP32 calls `manage-filtration-cycle` over verified HTTPS with its device ID and device secret. That Edge Function verifies the device-secret hash and calls database functions that are executable only by `service_role`. Operation UUIDs make retries idempotent. The app never sends or stores the device secret or service-role key.

Production migrations and the three sensor ingestion/sync Edge Functions listed at the top of this runbook have been deployed. Do not rerun them manually. Confirm the migration list still matches before any future supabase db push. The live schema could not be queried from this workspace; migration deployment is blocked until an authorized read-only schema/policy/grant preflight confirms the assumed base columns and any existing cross-device cycle references. Apply migrations in a controlled window, then deploy the Edge Functions and configure per-device MQTT bindings.

Rollback must be coordinated with function versions. The migration preserves table data and does not change existing device IDs; reverting the policies to anonymous access would restore an unsafe public surface. A rollback should first stop new function deployments, restore only reviewed prior grants/policies, and retain device assignments, signing keys, bindings, and enrollment records until a separate reviewed data-retention decision. No migration or function has been deployed by this work.

Prepare managed Edge Function secrets locally without putting values in command history:

```powershell
Copy-Item supabase/.env.production.example supabase/.env.production
# Edit supabase/.env.production locally; keep the copied file ignored.
supabase secrets set --env-file supabase/.env.production --project-ref ljpfhypcsdvodiwuxkmy
```

After explicit production approval and successful migration review:

```powershell
supabase db push --remote
supabase functions deploy receive-mqtt-sensor-data --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy manage-filtration-cycle --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy sync-offline-data --project-ref ljpfhypcsdvodiwuxkmy
supabase functions deploy authorize-ble-admin --project-ref ljpfhypcsdvodiwuxkmy
```

Before deploying `authorize-ble-admin`, configure the matching P-256 PKCS#8 private signing key as `AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY` in the managed Edge Function secrets. Keep its public `x || y` point in the local firmware `secrets.h`; the function remains JWT-verified (`verify_jwt = true`).

For an Android store build, configure EAS once and build with the repository's chosen production profile:

```powershell
npx.cmd eas-cli@latest build:configure
npx.cmd eas-cli@latest build --platform android --profile production
```

Review `eas.json`, application identifiers, signing credentials, permissions and environment variables before starting a release build. No app has been built or published as part of this review.

## Supabase schema and function

The function uses device id + SHA-256 of the device secret for authentication, validates UUIDv4 reading ids and ADC/status fields, and uses `(device_id, device_reading_id)` for retry idempotency. The migration adds this key to readings and alerts while preserving generated bigint row IDs. The migration must be applied before deploying this function version, or writes referencing its new columns will fail.

The linked production schema was inspected. sensor_readings contains turbidity_value (raw ADC, required), sensor_voltage, ntu_value, ntu_calibrated, and clarity_percentage. The table retains device-scoped RLS. The Supabase migration tracking table is present and all 34 local migration versions match production. sync_offline_sensor_readings(uuid,jsonb) is executable only by service_role; anon and authenticated cannot call it. The production device remains ownerless until the account completes the claim flow.

From `front-end`, authenticate the Supabase CLI against the intended project, then run the read-only preflight and dry run:

```powershell
supabase link --project-ref ljpfhypcsdvodiwuxkmy
supabase db query --file supabase/preflight.sql --read-only --remote
supabase db push --dry-run --remote
```

Review the displayed columns, policies, indexes, target project and migration list. At the current deployment, no migration versions are pending. If the live schema has changed, stop and reconcile migration history before proceeding. Do not run supabase db push unless a new migration is intentionally added.

```powershell
supabase db push --remote
supabase functions deploy receive-sensor-data --project-ref ljpfhypcsdvodiwuxkmy
```

Set `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` as managed Edge Function secrets (never in the repository, frontend `.env`, firmware, or command history). Confirm the function's `verify_jwt = false` setting remains intentional because device authentication uses the device headers. The current deployed versions are recorded in the status summary at the top of this runbook. Only deploy additional functions after reviewing their source and required environment secrets.

### Device-secret rotation

If the secret may have been exposed, generate a new random secret locally, update the ignored firmware `secrets.h`, calculate its lowercase SHA-256 digest locally, then update only `devices.device_key_hash` for that device through an authorized Supabase SQL session. Coordinate the database hash update with reflashing the device so they use the same secret. Never print, paste, commit, or log the raw secret. Verify only that the device can authenticate after rotation. The read-only review checked that the production hash has the expected 64-character lowercase hex shape; it did not compare it with the local secret.

## Physical integration checks

After wiring has been independently verified, test the sensor voltage at the ESP32 ADC input before connecting it. Confirm it remains within the ESP32-S3 electrical limits through sensor power-up and all operating conditions. Then verify the OLED address/display, RGB polarity/current limiting, ADC stability, Wi-Fi provisioning and HTTPS upload. Use actual measured readings only. Confirm that retrying one captured reading id does not create a second row, that a new id does, and that warning/poor transitions create at most one alert per reading. Check live monitoring, history and alert rendering in the native app.

History fetches the selected period in 1000-row pages for full-period statistics and a sampled trend; the table displays at most the latest 500 rows to keep the screen responsive. The production `sensor_readings` table is currently included in the `supabase_realtime` publication. Physical hardware and production access are required for the electrical, calibration, end-to-end BLE/TLS, and post-migration validation steps.
