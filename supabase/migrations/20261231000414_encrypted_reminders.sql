create table public.reminders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  task_id uuid,
  encrypted_title text not null check (encrypted_title ~ '^e2ee:v1:[A-Za-z0-9+/=]+:[A-Za-z0-9+/=]+$' and length(encrypted_title) <= 8192),
  notify_at timestamptz not null check (isfinite(notify_at)),
  dismissed_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reminders_owned_task foreign key (task_id, user_id)
    references public.tasks(id, user_id) on delete set null (task_id)
);

create index reminders_owner_notification_idx on public.reminders (user_id, notify_at, id);
create index reminders_linked_task_idx on public.reminders (task_id, user_id) where task_id is not null;

alter table public.reminders enable row level security;
revoke all on public.reminders from public, anon;
grant select, insert, update on public.reminders to authenticated;
create policy reminders_owner on public.reminders
  for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- Delivery only updates notified_at. A reschedule opens a new delivery
-- opportunity without clearing the receipt when editing text or dismissing.
create function public.update_reminder_metadata()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.notify_at is distinct from old.notify_at then
    new.notified_at := null;
  end if;
  if (new.notify_at, new.encrypted_title, new.task_id, new.dismissed_at)
      is distinct from (old.notify_at, old.encrypted_title, old.task_id, old.dismissed_at) then
    new.updated_at := statement_timestamp();
  else
    new.updated_at := old.updated_at;
  end if;
  return new;
end;
$$;
create trigger reminders_update_metadata
  before update on public.reminders
  for each row execute function public.update_reminder_metadata();
revoke all on function public.update_reminder_metadata() from public;
