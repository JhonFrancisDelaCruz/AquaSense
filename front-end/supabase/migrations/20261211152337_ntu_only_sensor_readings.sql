begin;

-- Replace ADC/voltage-based cycle snapshots with the NTU value from firmware.
do $$
declare
  proc record;
  definition text;
begin
  for proc in
    select p.oid
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where p.prokind = 'f'
      and n.nspname = 'public'
      and p.proname in (
        'aquasense_reject_inactive_cycle_device',
        'start_filtration_cycle',
        'complete_filtration_cycle'
      )
  loop
    definition := pg_get_functiondef(proc.oid);
    definition := replace(definition, 'turbidity_value', 'ntu_value');
    execute definition;
  end loop;
end;
$$;

-- Offline sensor sync now accepts only the ESP32-produced NTU value.
do $$
declare
  definition text;
  updated text;
begin
  definition := pg_get_functiondef(
    'public.sync_offline_sensor_readings(uuid,jsonb)'::regprocedure
  );
  updated := definition;

  updated := replace(updated,
    '  v_turbidity_value_numeric numeric;' || E'\n' ||
    '  v_turbidity_value numeric;' || E'\n',
    ''
  );
  updated := replace(updated,
    '  v_sensor_voltage numeric;' || E'\n' ||
    '  v_clarity_percentage numeric;' || E'\n' ||
    '  v_ntu_calibrated boolean;' || E'\n',
    ''
  );

  updated := replace(updated,
    '      if pg_catalog.jsonb_typeof(v_item->''water_status'') is distinct from ''string''' || E'\n' ||
    '         or pg_catalog.jsonb_typeof(v_item->''created_at'') is distinct from ''string''' || E'\n' ||
    '         or pg_catalog.jsonb_typeof(v_item->''ntu_calibrated'') is distinct from ''boolean''' || E'\n' ||
    '         or pg_catalog.jsonb_typeof(v_item->''turbidity_value'') is distinct from ''number''' || E'\n' ||
    '         or (v_item ? ''sensor_voltage''' || E'\n' ||
    '           and pg_catalog.jsonb_typeof(v_item->''sensor_voltage'') not in (''number'', ''null''))' || E'\n' ||
    '         or (v_item ? ''ntu_value''' || E'\n' ||
    '           and pg_catalog.jsonb_typeof(v_item->''ntu_value'') not in (''number'', ''null''))' || E'\n' ||
    '         or (v_item ? ''clarity_percentage''' || E'\n' ||
    '           and pg_catalog.jsonb_typeof(v_item->''clarity_percentage'') not in (''number'', ''null'')) then',
    '      if pg_catalog.jsonb_typeof(v_item->''water_status'') is distinct from ''string''' || E'\n' ||
    '         or pg_catalog.jsonb_typeof(v_item->''created_at'') is distinct from ''string''' || E'\n' ||
    '         or pg_catalog.jsonb_typeof(v_item->''ntu_value'') is distinct from ''number'' then'
  );

  updated := replace(updated,
    '      v_ntu_calibrated := (v_item->>''ntu_calibrated'')::boolean;' || E'\n' ||
    '      v_turbidity_value_numeric := (v_item->>''turbidity_value'')::numeric;' || E'\n' ||
    '      if v_turbidity_value_numeric < 0 or v_turbidity_value_numeric > 3000 then' || E'\n' ||
    '        device_reading_id := v_reading_id;' || E'\n' ||
    '        synced := false;' || E'\n' ||
    '        return next;' || E'\n' ||
    '        continue;' || E'\n' ||
    '      end if;' || E'\n' ||
    '      v_turbidity_value := v_turbidity_value_numeric;' || E'\n' ||
    '      v_sensor_voltage := case' || E'\n' ||
    '        when pg_catalog.jsonb_typeof(v_item->''sensor_voltage'') = ''number''' || E'\n' ||
    '          then (v_item->>''sensor_voltage'')::numeric' || E'\n' ||
    '        else null' || E'\n' ||
    '      end;' || E'\n' ||
    '      v_ntu := case' || E'\n' ||
    '        when pg_catalog.jsonb_typeof(v_item->''ntu_value'') = ''number''' || E'\n' ||
    '          then (v_item->>''ntu_value'')::numeric' || E'\n' ||
    '        else null' || E'\n' ||
    '      end;' || E'\n' ||
    '      v_clarity_percentage := case' || E'\n' ||
    '        when pg_catalog.jsonb_typeof(v_item->''clarity_percentage'') = ''number''' || E'\n' ||
    '          then (v_item->>''clarity_percentage'')::numeric' || E'\n' ||
    '        else null' || E'\n' ||
    '      end;',
    '      v_ntu := (v_item->>''ntu_value'')::numeric;'
  );

  updated := replace(updated,
    '      if v_status not in (''Good'', ''Warning'', ''Poor'', ''Uncalibrated'')' || E'\n' ||
    '         or v_created_at is null' || E'\n' ||
    '         or v_turbidity_value is null' || E'\n' ||
    '         or (v_sensor_voltage is not null' || E'\n' ||
    '           and (v_sensor_voltage < 0 or v_sensor_voltage > 5))' || E'\n' ||
    '         or (v_clarity_percentage is not null' || E'\n' ||
    '           and (v_clarity_percentage < 0 or v_clarity_percentage > 100))' || E'\n' ||
    '         or (v_ntu_calibrated' || E'\n' ||
    '           and (v_ntu is null or v_ntu < 0 or v_ntu > 3000))' || E'\n' ||
    '         or (not v_ntu_calibrated and v_ntu is not null) then',
    '      if v_status not in (''Good'', ''Warning'', ''Poor'', ''Uncalibrated'')' || E'\n' ||
    '         or v_created_at is null' || E'\n' ||
    '         or v_ntu is null or v_ntu < 0 or v_ntu > 3000 then'
  );

  updated := replace(updated,
    '        device_id,' || E'\n' ||
    '        turbidity_value,' || E'\n' ||
    '        sensor_voltage,' || E'\n' ||
    '        ntu_value,' || E'\n' ||
    '        ntu_calibrated,' || E'\n' ||
    '        clarity_percentage,' || E'\n' ||
    '        water_status,',
    '        device_id,' || E'\n' ||
    '        ntu_value,' || E'\n' ||
    '        water_status,'
  );
  updated := replace(updated,
    '        p_device_id,' || E'\n' ||
    '        v_turbidity_value,' || E'\n' ||
    '        v_sensor_voltage,' || E'\n' ||
    '        v_ntu,' || E'\n' ||
    '        v_ntu_calibrated,' || E'\n' ||
    '        v_clarity_percentage,' || E'\n' ||
    '        v_status,',
    '        p_device_id,' || E'\n' ||
    '        v_ntu,' || E'\n' ||
    '        v_status,'
  );

  updated := replace(updated,
    '          and v_existing.turbidity_value = v_turbidity_value' || E'\n' ||
    '          and (' || E'\n' ||
    '            (' || E'\n' ||
    '              v_ntu_calibrated' || E'\n' ||
    '              and v_existing.ntu_calibrated' || E'\n' ||
    '              and v_existing.ntu_value is not distinct from v_ntu' || E'\n' ||
    '              and v_existing.sensor_voltage is not distinct from v_sensor_voltage' || E'\n' ||
    '              and v_existing.clarity_percentage is not distinct from v_clarity_percentage' || E'\n' ||
    '            )' || E'\n' ||
    '            or (' || E'\n' ||
    '              not v_ntu_calibrated' || E'\n' ||
    '              and not v_existing.ntu_calibrated' || E'\n' ||
    '              and v_existing.ntu_value is null' || E'\n' ||
    '              and v_existing.sensor_voltage is not distinct from v_sensor_voltage' || E'\n' ||
    '              and v_existing.clarity_percentage is not distinct from v_clarity_percentage' || E'\n' ||
    '            )' || E'\n' ||
    '          );',
    '          and v_existing.ntu_value is not distinct from v_ntu;'
  );

  if updated = definition
     or position('turbidity_value' in updated) > 0
     or position('sensor_voltage' in updated) > 0
     or position('ntu_calibrated' in updated) > 0
     or position('clarity_percentage' in updated) > 0 then
    raise exception 'Could not safely rewrite offline sensor sync for NTU-only schema';
  end if;
  execute updated;
end;
$$;

alter table public.sensor_readings
  drop constraint if exists sensor_readings_calibrated_ntu_check,
  drop constraint if exists sensor_readings_sensor_voltage_range_check,
  drop constraint if exists sensor_readings_clarity_percentage_range_check;

alter table public.sensor_readings
  drop column if exists turbidity_value,
  drop column if exists sensor_voltage,
  drop column if exists ntu_calibrated,
  drop column if exists clarity_percentage;

alter table public.sensor_readings
  alter column ntu_value set not null;

comment on column public.sensor_readings.ntu_value is
  'Numeric NTU calculated by ESP32 firmware; this is the only stored sensor measurement.';

commit;
