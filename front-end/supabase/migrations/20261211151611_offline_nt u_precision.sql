begin;

-- Keep the legacy compatibility field in NTU units (not ADC), including decimals.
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
    'v_turbidity_value integer;',
    'v_turbidity_value numeric;'
  );
  updated_definition := replace(
    updated_definition,
    'if v_turbidity_value_numeric <> trunc(v_turbidity_value_numeric)' || E'\n' ||
    '         or v_turbidity_value_numeric < 0' || E'\n' ||
    '         or v_turbidity_value_numeric > 4095 then',
    'if v_turbidity_value_numeric < 0 or v_turbidity_value_numeric > 3000 then'
  );
  updated_definition := replace(
    updated_definition,
    'v_turbidity_value := v_turbidity_value_numeric::integer;',
    'v_turbidity_value := v_turbidity_value_numeric;'
  );
  if updated_definition = current_definition
     or position('v_turbidity_value integer;' in updated_definition) > 0
     or position('v_turbidity_value_numeric::integer' in updated_definition) > 0 then
    raise exception 'Could not update offline NTU compatibility value';
  end if;
  execute updated_definition;
end;
$$;

comment on column public.sensor_readings.turbidity_value is
  'Temporary legacy compatibility mirror of firmware-calculated NTU, preserving decimals. Never ADC.';

commit;
