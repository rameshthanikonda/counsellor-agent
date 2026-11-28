-- Run this in your Supabase SQL Editor to enable full cloud persistence for Users, Sessions, and Activity Logs.

create table if not exists public.users (
  id text primary key,
  name text not null,
  email text unique,
  password_hash text,
  role text not null default 'USER',
  provider text not null default 'credentials',
  created_at timestamptz not null default now()
);

create table if not exists public.counselling_sessions (
  id text primary key,
  user_id text references public.users(id) on delete set null,
  title text not null,
  pinned boolean not null default false,
  messages jsonb not null default '[]'::jsonb,
  session_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.user_activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_counselling_sessions_user_updated
  on public.counselling_sessions (user_id, updated_at desc);

create index if not exists idx_user_activity_logs_created
  on public.user_activity_logs (created_at desc);

alter table public.users enable row level security;
alter table public.counselling_sessions enable row level security;
alter table public.user_activity_logs enable row level security;

-- Service role bypasses RLS; allow demo policies for anon evaluation
drop policy if exists "Allow all access to users" on public.users;
create policy "Allow all access to users"
  on public.users for all using (true) with check (true);

drop policy if exists "Allow all access to counselling_sessions" on public.counselling_sessions;
create policy "Allow all access to counselling_sessions"
  on public.counselling_sessions for all using (true) with check (true);

drop policy if exists "Allow all access to user_activity_logs" on public.user_activity_logs;
create policy "Allow all access to user_activity_logs"
  on public.user_activity_logs for all using (true) with check (true);
