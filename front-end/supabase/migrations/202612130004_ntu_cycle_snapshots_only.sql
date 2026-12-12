begin;

-- Older cycle snapshots may contain raw ADC counts. Their unit cannot be
-- reliably inferred, so clear only those measurements and preserve cycle history.
alter table public.filtration_cycles
  add column if not exists measurement_unit text not null default 'ntu';

do $
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'filtration_cycles_measurement_unit_check'
      and conrelid = 'public.filtration_cycles'::regclass
  ) then
    alter table public.filtration_cycles
      add constraint filtration_cycles_measurement_unit_check
      check (measurement_unit = 'ntu');
  end if;
end
$;

update public.filtration_cycles
set initial_turbidity = null,
    final_turbidity = null,
    measurement_unit = 'ntu'
where initial_turbidity is not null
   or final_turbidity is not null;

comment on column public.filtration_cycles.measurement_unit is
  'Unit for filtration-cycle sensor snapshots. NTU is the only supported unit.';
comment on column public.filtration_cycles.initial_turbidity is
  'Initial NTU value captured by the ESP32 firmware for this cycle; null when unavailable.';
comment on column public.filtration_cycles.final_turbidity is
  'Final NTU value captured by the ESP32 firmware for this cycle; null when unavailable.';

commit;
