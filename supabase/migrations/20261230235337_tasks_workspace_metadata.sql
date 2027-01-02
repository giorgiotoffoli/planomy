-- Older completed tasks have no recorded completion date.
alter table public.tasks add column completed_at timestamptz;
alter table public.user_preferences add column tasks_list_order uuid[] not null default '{}';

create function public.set_task_completion_timestamp()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if not new.completed then
    new.completed_at := null;
  elsif tg_op = 'INSERT' then
    new.completed_at := statement_timestamp();
  elsif new.completed is distinct from old.completed then
    new.completed_at := statement_timestamp();
  else
    new.completed_at := old.completed_at;
  end if;
  return new;
end;
$$;

create trigger tasks_set_completion_timestamp
before insert or update of completed, completed_at on public.tasks
for each row execute function public.set_task_completion_timestamp();

revoke all on function public.set_task_completion_timestamp() from public;

-- Lock the parent before detaching records so concurrent inserts cannot be
-- cascaded away between the detach and delete.
create function public.delete_tasks_workspace_list(p_list_id uuid)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  owner_id uuid := auth.uid();
begin
  perform 1 from public.lists
  where id = p_list_id and user_id = owner_id
  for update;

  if not found then
    raise exception 'List not found';
  end if;

  update public.tasks set list_id = null, category_id = null
  where list_id = p_list_id and user_id = owner_id;

  update public.events set list_id = null, category_id = null
  where list_id = p_list_id and user_id = owner_id;

  delete from public.lists where id = p_list_id and user_id = owner_id;
end;
$$;

revoke all on function public.delete_tasks_workspace_list(uuid) from public, anon;
grant execute on function public.delete_tasks_workspace_list(uuid) to authenticated;
