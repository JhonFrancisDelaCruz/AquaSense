# AquaSense Project Handover

Last updated: 2026-12-11

## Current deployment status

The source repository and linked production Supabase project have been inspected and reconciled.

- Repository: JhonFrancisDelaCruz/Water-Filtration, branch main.
- The 34 previously applied migration versions remain aligned with production. One new migration, `202612130004_ntu_cycle_snapshots_only.sql`, is pending deployment.
- Production schema migrations for NTU-only sensor readings, offline sync, owner-only access, one-device-per-owner, QR claim hardening, profile cleanup, and MQTT binding are tracked in the project migrations.
- Active Edge Functions: receive-sensor-data v16, receive-mqtt-sensor-data v4, sync-offline-data v3, authorize-ble-admin v3, enroll-device v3, list-assigned-devices v3, claim-device v1, manage-filtration-cycle v2.
- Production inventory: one active device, one unexpired unconsumed QR claim token, one enabled MQTT binding, zero owners, and zero sensor readings. The device remains ownerless until the user completes the authenticated QR or BLE PIN claim.
- The production MQTT binding maps username AquaSense_esp32 to the device-scoped topic aquasense/devices/{device_uuid}/turbidity.
- The ESP32 calculates NTU locally. Only `ntu_value` is sent through MQTT/BLE and stored in `sensor_readings`; raw ADC, voltage, calibration flags, and clarity percentage are not sent or stored. The app displays the firmware value without recalculating it.
- The offline sync RPC validates and stores NTU only, and can be executed only by service_role.
- Profile RLS policies and auth/profile triggers were deduplicated. The remaining Supabase warnings are leaked-password protection disabled and the intentional authenticated SECURITY DEFINER ownership helper functions.

## Product and architecture rules

- Mobile stack: Expo / React Native, Supabase Auth, PostgreSQL, Realtime, Edge Functions, BLE, and EMQX MQTT.
- Account model: one authenticated Owner per device/account. Do not restore Admin, Viewer, guest, access-request, or member-management UI.
- Registration: create/login to an account first, then claim the existing provisioned device by one-time QR token or BLE PIN. QR claim does not require BLE discovery. BLE PIN is the fallback.
- Monitoring before device claim shows the no-device state. Device data and management require an active Owner assignment.
- Filtration is manual. There is no pump or automated water movement.
- Sensor readings must be physical. Never generate fake, random, or hard-coded readings.
- The ESP32 uses its ADC internally to digitize the SEN0189 analog output, converts the resulting voltage to an NTU estimate, and sends NTU only. The conversion curve remains provisional until tested against known NTU reference solutions; never claim drinking-water safety.
- The app's graph, history, water clarity bar, status indicators, and filtration progress all use firmware-provided NTU. ADC counts are not an app measurement.
- The app derives its relative clarity indicator from NTU using the configured project scale. It is a project indicator, not a drinking-water safety result.
- Offline readings retain the original UUID reading ID and NTU value so retries are idempotent and history remains consistent.

## Current source changes

- `TURBIDITY_NTU_CALIBRATED` remains `0`: the firmware reports numeric NTU estimates for app use, but the conversion curve is not claimed as validated.
- Online and MQTT ingestion store `ntu_value` as the only sensor measurement.
- Offline sync validates NTU from 0 to 3000 and does not accept ADC-only records.
- Monitoring and history charts plot NTU only; no raw ADC axis, ADC progress calculation, or ADC-based cycle recommendation remains.
- Added sensor graph scale helper and Deno regression tests.
- Migration history was restored from the production migration ledger and aligned exactly with production. Do not rename applied migration versions or manually repair migration history.
- Added a local P-256 signing-key generator. It writes private material only under ignored front-end/.secrets/ and never prints the private key.

## Known blocker: BLE cycle authorization signing key

The previously reported ADMIN_SIGNING_KEY_INVALID error means the server-side P-256 PKCS#8 private PEM is invalid or not parseable. Code deployment alone cannot fix this secret.

1. From front-end, run node scripts/generate-admin-signing-key.mjs only if intentionally rotating the key.
2. Copy the full PEM from front-end/.secrets/aquasense-admin-cert-private.pem into Supabase Edge Function secret AQUASENSE_ADMIN_CERT_SIGNING_PRIVATE_KEY.
3. Copy the 128-character public hex from front-end/.secrets/aquasense-admin-cert-public-key.hex into Supabase Edge Function secret AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX.
4. Put the same public hex in the ignored local Aquasense_ESP32/secrets.h macro AQUASENSE_ADMIN_CERT_PUBLIC_KEY_HEX.
5. Rebuild and flash the firmware after rotating the key. Never commit the private PEM or place it in firmware or the app.
6. After the device is claimed by its Owner, re-enroll the app's BLE authorization key.

The private key is used by authorize-ble-admin; manage-filtration-cycle verifies the certificate using the matching public key. Do not bypass signature checks or remove the fail-closed behavior.

## Required local follow-up

From PowerShell:

```powershell
Set-Location C:\AquaSense
git pull origin main
```

Then verify the local generated signing-key script and .gitignore are present. Do not run a broad git add -A when committing future work; stage only intended source files and review git status first.

After the server key is configured, rebuild/flash firmware, claim the device with the account, then test:
- QR claim and app session/device persistence after restart.
- BLE PIN claim fallback.
- Live MQTT ingestion and Realtime chart updates.
- BLE offline readings, local queue persistence, and service_role cloud sync.
- Manual filtration cycle start/complete after owner authorization is enrolled.
- NTU estimates are displayed; the conversion curve remains provisional until validated against known NTU reference solutions.
- Chart uses real NTU values and scales its y-axis to the NTU range.

## Validation limitations

The source-only checks from the earlier coding session included focused Deno tests and TypeScript checking, but the latest chart and migration-history edits have not been run through the local toolchain in this session. No Expo Android build, EAS build, Arduino firmware compile/flash, physical sensor test, or end-to-end MQTT/BLE test was performed during this deployment session. The newly added sensorGraphScale_test.ts should be run with the project's Deno test workflow.

The production database and Edge Function versions were inspected after deployment. The Expo app and firmware still require local build/hardware validation. The Auth setting Leaked Password Protection remains disabled; enable it in Supabase Dashboard → Authentication → Settings → Password Security when available.

## Safety and secret handling

- Never commit secrets.h, mqtt_secrets.h, .env files, the service-role key, the EMQX webhook secret, or the P-256 private signing key.
- Keep device secrets server-side as SHA-256 hashes; never include the device secret in a QR code or app bundle.
- Do not clear production data, reset devices, or change owner assignments without explicit approval.
- Do not run db push when local and remote migration versions differ. Reconcile the exact applied SQL first.
- Never enable NTU calibration from a single muddy/clear sample or from unverified estimated NTU values.
