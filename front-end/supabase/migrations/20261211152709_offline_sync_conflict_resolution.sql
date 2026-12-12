do $$
declare
  definition text;
  updated text;
begin
  definition := pg_get_functiondef(
    'public.sync_offline_sensor_readings(uuid,jsonb)'::regprocedure
  );
  updated := replace(
    definition,
    'AS $function$' || E'\n' || 'declare',
    'AS $function$' || E'\n' || '#variable_conflict use_column' || E'\n' || 'declare'
  );
  if updated = definition then
    raise exception 'Could not set offline sync conflict resolution';
  end if;
  execute updated;
end;
$$;
