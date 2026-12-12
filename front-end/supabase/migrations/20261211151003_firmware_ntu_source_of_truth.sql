begin;

-- Remove the old ADC-based history as requested. New readings begin cleanly as NTU.
delete from public.sensor_readings;

-- NTU is calculated on the ESP32. Sensor voltage is no longer required or stored.
alter table public.sensor_readings
  drop constraint if exists sensor_readings_calibrated_ntu_check;

alter table public.sensor_readings
  add constraint sensor_readings_calibrated_ntu_check
  check (
    (ntu_calibrated and ntu_value is not null)
    or
    (not ntu_calibrated and ntu_value is null)
  );

comment on column public.sensor_readings.turbidity_value is
  'Temporary compatibility mirror of rounded firmware NTU. Never stores raw ADC.';
comment on column public.sensor_readings.sensor_voltage is
  'Legacy nullable field. New firmware readings do not send or store voltage.';
comment on column public.sensor_readings.ntu_value is
  'Numeric NTU calculated by ESP32 firmware; app and backend store/display this exact value.';

-- Offline sync still has legacy compatibility fields, but no longer requires voltage
-- to accompany the firmware-calculated NTU value.
do $$
declare
  current_definition text;
  updated_definition text;
begin
  current_definition := pg_get_functiondef(
    'public.sync_offline_sensor_readings(uuid,jsonb)'::regprocedure
  );
  updated_definition := replace(
    current_definition,
    'or v_sensor_voltage is null or ',
    'or '
  );
  if updated_definition = current_definition then
    raise exception 'Could not update offline NTU validation rule';
  end if;
  execute updated_definition;
end;
$$;

commit;
