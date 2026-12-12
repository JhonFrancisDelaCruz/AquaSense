begin;

select plan(8);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sensor_readings'
      and column_name = 'ntu_value' and is_nullable = 'NO'
  ),
  'NTU is the required sensor measurement'
);

select ok(
  not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'sensor_readings'
      and column_name in ('turbidity_value', 'raw_adc', 'sensor_voltage', 'ntu_calibrated', 'clarity_percentage')
  ),
  'ADC, voltage, and duplicate derived fields are not stored as sensor measurements'
);

select ok(
  has_function_privilege('service_role', 'public.sync_offline_sensor_readings(uuid,jsonb)', 'EXECUTE'),
  'service_role can execute offline sync'
);

select ok(
  not has_function_privilege('anon', 'public.sync_offline_sensor_readings(uuid,jsonb)', 'EXECUTE'),
  'anon cannot execute offline sync'
);

select ok(
  not has_function_privilege('authenticated', 'public.sync_offline_sensor_readings(uuid,jsonb)', 'EXECUTE'),
  'authenticated cannot execute offline sync directly'
);

select ok(
  exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'sync_offline_sensor_readings'
      and pg_get_functiondef(p.oid) ilike '%ntu_value%'
  ),
  'offline sync function validates NTU'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'filtration_cycles'
      and column_name in ('initial_turbidity', 'final_turbidity')
  ),
  'filtration cycle snapshots retain NTU values'
);

select ok(
  exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'filtration_cycles'
      and column_name = 'measurement_unit'
  ),
  'filtration cycle snapshots declare their measurement unit'
);

select * from finish();
rollback;
