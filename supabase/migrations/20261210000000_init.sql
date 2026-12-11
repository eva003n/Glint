-- Glint — initial schema
-- Threads, messages and public read-only snapshots, all scoped to auth.users.
-- Every table has Row Level Security ON: the database itself refuses cross-user access,
-- so a bug in an API route cannot leak another user's data.

-- On Supabase, pgcrypto lives in the "extensions" schema, so its functions are schema-qualified below.
create extension if not exists pgcrypto with schema extensions;

-- ─────────────────────────────────────────────────────────────
-- Threads: one chat session per row
-- ─────────────────────────────────────────────────────────────
create table public.threads (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title       text not null default 'New thread' check (char_length(title) between 1 and 120),
  mode        text not null default 'ui' check (mode in ('ui', 'diagram', 'spec')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index threads_user_updated_idx on public.threads (user_id, updated_at desc);

-- ─────────────────────────────────────────────────────────────
-- Messages: belong to a thread, and to the thread's owner
-- ─────────────────────────────────────────────────────────────
create table public.messages (
  id          uuid primary key default gen_random_uuid(),
  thread_id   uuid not null references public.threads (id) on delete cascade,
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  role        text not null check (role in ('user', 'assistant')),
  content     text not null check (char_length(content) <= 60000),
  mode        text check (mode in ('ui', 'diagram', 'spec')),
  created_at  timestamptz not null default now()
);

create index messages_thread_created_idx on public.messages (thread_id, created_at);
create index messages_user_created_idx on public.messages (user_id, created_at desc);

-- ─────────────────────────────────────────────────────────────
-- Snapshots: frozen copy of one artifact, readable by link only
-- ─────────────────────────────────────────────────────────────
create table public.snapshots (
  id          uuid primary key default gen_random_uuid(),
  share_id    text not null unique default encode(extensions.gen_random_bytes(12), 'hex'),
  user_id     uuid not null default auth.uid() references auth.users (id) on delete cascade,
  thread_id   uuid references public.threads (id) on delete set null,
  title       text not null check (char_length(title) between 1 and 120),
  kind        text not null check (kind in ('html', 'markdown', 'mermaid', 'json')),
  language    text,
  content     text not null check (char_length(content) <= 60000),
  created_at  timestamptz not null default now()
);

create index snapshots_user_idx on public.snapshots (user_id, created_at desc);

-- ─────────────────────────────────────────────────────────────
-- Row Level Security
-- ─────────────────────────────────────────────────────────────
alter table public.threads   enable row level security;
alter table public.messages  enable row level security;
alter table public.snapshots enable row level security;

-- threads: owner only, for every operation
create policy "threads: owner can read"   on public.threads for select to authenticated using (user_id = (select auth.uid()));
create policy "threads: owner can insert" on public.threads for insert to authenticated with check (user_id = (select auth.uid()));
create policy "threads: owner can update" on public.threads for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "threads: owner can delete" on public.threads for delete to authenticated using (user_id = (select auth.uid()));

-- messages: owner only; inserts must also target a thread the user owns
create policy "messages: owner can read" on public.messages for select to authenticated using (user_id = (select auth.uid()));
create policy "messages: owner can insert into own thread" on public.messages for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.threads t where t.id = thread_id and t.user_id = (select auth.uid()))
  );
create policy "messages: owner can delete" on public.messages for delete to authenticated using (user_id = (select auth.uid()));

-- snapshots: owner can create / list / revoke their own. No public SELECT policy:
-- anonymous visitors go through get_snapshot() below, which needs the exact share_id,
-- so snapshots cannot be listed or enumerated with the public anon key.
create policy "snapshots: owner can read"   on public.snapshots for select to authenticated using (user_id = (select auth.uid()));
create policy "snapshots: owner can insert" on public.snapshots for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (thread_id is null or exists (select 1 from public.threads t where t.id = thread_id and t.user_id = (select auth.uid())))
  );
create policy "snapshots: owner can delete" on public.snapshots for delete to authenticated using (user_id = (select auth.uid()));

-- ─────────────────────────────────────────────────────────────
-- Public read of a single snapshot by its unguessable share id
-- ─────────────────────────────────────────────────────────────
create or replace function public.get_snapshot(p_share_id text)
returns table (share_id text, title text, kind text, language text, content text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select s.share_id, s.title, s.kind, s.language, s.content, s.created_at
  from public.snapshots s
  where s.share_id = p_share_id
  limit 1;
$$;

revoke all on function public.get_snapshot(text) from public;
grant execute on function public.get_snapshot(text) to anon, authenticated;

-- Keep threads.updated_at fresh when a message lands, so the sidebar sorts by activity
create or replace function public.touch_thread()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.threads set updated_at = now() where id = new.thread_id;
  return new;
end;
$$;

create trigger messages_touch_thread
after insert on public.messages
for each row execute function public.touch_thread();
