begin;

-- Older cycle snapshots may contain raw ADC counts. Their unit cannot be
-- reliably inferred, so clear only those measurements and preserve cycle history.
update public.filtration_cycles
set initial_turbidity = null,
    final_turbidity = null
where initial_turbidity is not null
   or final_turbidity is not null;

comment on column public.filtration_cycles.initial_turbidity is
  'Initial NTU value captured by the ESP32 firmware for this cycle; null when unavailable.';
comment on column public.filtration_cycles.final_turbidity is
  'Final NTU value captured by the ESP32 firmware for this cycle; null when unavailable.';

commit;
