create table public.note_folders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  parent_id uuid,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint note_folders_id_user_id_key unique (id, user_id),
  constraint note_folders_name_encrypted check (name like 'e2ee:v1:%'),
  constraint note_folders_parent_owner_fkey
    foreign key (parent_id, user_id)
    references public.note_folders (id, user_id)
    on delete set null (parent_id),
  constraint note_folders_no_self_parent check (parent_id is null or parent_id <> id)
);

create table public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  folder_id uuid,
  title text not null,
  content text not null,
  pinned boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notes_id_user_id_key unique (id, user_id),
  constraint notes_title_encrypted check (title like 'e2ee:v1:%'),
  constraint notes_content_encrypted check (content like 'e2ee:v1:%'),
  constraint notes_folder_owner_fkey
    foreign key (folder_id, user_id)
    references public.note_folders (id, user_id)
    on delete set null (folder_id)
);

create table public.note_tags (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint note_tags_id_user_id_key unique (id, user_id),
  constraint note_tags_name_encrypted check (name like 'e2ee:v1:%')
);

create table public.note_tag_links (
  note_id uuid not null,
  tag_id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (note_id, tag_id),
  constraint note_tag_links_note_owner_fkey
    foreign key (note_id, user_id)
    references public.notes (id, user_id)
    on delete cascade,
  constraint note_tag_links_tag_owner_fkey
    foreign key (tag_id, user_id)
    references public.note_tags (id, user_id)
    on delete cascade
);

create index note_folders_user_parent_idx
  on public.note_folders (user_id, parent_id, name);
create index notes_user_updated_idx
  on public.notes (user_id, updated_at desc)
  where deleted_at is null;
create index notes_user_deleted_idx
  on public.notes (user_id, deleted_at desc)
  where deleted_at is not null;
create index notes_user_pinned_idx
  on public.notes (user_id, updated_at desc)
  where pinned and deleted_at is null;
create index note_tags_user_idx on public.note_tags (user_id, created_at);
create index note_tag_links_user_note_idx
  on public.note_tag_links (user_id, note_id);
create index note_tag_links_user_tag_idx
  on public.note_tag_links (user_id, tag_id);

alter table public.note_folders enable row level security;
alter table public.notes enable row level security;
alter table public.note_tags enable row level security;
alter table public.note_tag_links enable row level security;

grant select, insert, update, delete on public.note_folders to authenticated;
grant select, insert, update, delete on public.notes to authenticated;
grant select, insert, update, delete on public.note_tags to authenticated;
grant select, insert, update, delete on public.note_tag_links to authenticated;

create policy "Users can read their note folders"
  on public.note_folders for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their note folders"
  on public.note_folders for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their note folders"
  on public.note_folders for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can delete their note folders"
  on public.note_folders for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their notes"
  on public.notes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their notes"
  on public.notes for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their notes"
  on public.notes for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can delete their notes"
  on public.notes for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their note tags"
  on public.note_tags for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their note tags"
  on public.note_tags for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their note tags"
  on public.note_tags for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can delete their note tags"
  on public.note_tags for delete to authenticated
  using ((select auth.uid()) = user_id);

create policy "Users can read their note tag links"
  on public.note_tag_links for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Users can create their note tag links"
  on public.note_tag_links for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Users can update their note tag links"
  on public.note_tag_links for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
create policy "Users can delete their note tag links"
  on public.note_tag_links for delete to authenticated
  using ((select auth.uid()) = user_id);
