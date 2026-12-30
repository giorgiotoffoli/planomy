begin;

-- Keep inherited colors live while remembering whether a stored item color was
-- chosen by the user or assigned automatically. Existing item colors remain
-- untouched and keep their legacy explicit behavior when this value is null.
alter table public.tasks
  add column if not exists color_source text;
alter table public.events
  add column if not exists color_source text;
alter table public.event_occurrence_exceptions
  add column if not exists color_source text;

alter table public.tasks
  drop constraint if exists tasks_color_source_check;
alter table public.tasks
  add constraint tasks_color_source_check check (
    color_source is null or color_source = any (array['automatic', 'explicit']::text[])
  );

alter table public.events
  drop constraint if exists events_color_source_check;
alter table public.events
  add constraint events_color_source_check check (
    color_source is null or color_source = any (array['automatic', 'explicit']::text[])
  );

alter table public.event_occurrence_exceptions
  drop constraint if exists event_occurrence_exceptions_color_source_check;
alter table public.event_occurrence_exceptions
  add constraint event_occurrence_exceptions_color_source_check check (
    color_source is null or color_source = any (array['automatic', 'explicit']::text[])
  );

notify pgrst, 'reload schema';
commit;
