-- Career Counsellor Agent — Supabase schema
-- Run once in the Supabase SQL editor (Project → SQL → New query), then set DATA_BACKEND=supabase.
--
-- Tables are prefixed cc_ so they never collide with other apps' tables in the same project.
-- Row Level Security is ENABLED with NO policies: the public anon key cannot read or write
-- anything. All access goes through the Next.js server using SUPABASE_SERVICE_ROLE_KEY, which
-- enforces per-user scoping in code.

create table if not exists public.cc_users (
  id text primary key,
  name text not null,
  email text,
  password_hash text,
  role text not null default 'USER' check (role in ('USER', 'COUNSELLOR', 'ADMIN')),
  provider text not null default 'credentials',
  created_at timestamptz not null default now()
);
create unique index if not exists cc_users_email_provider on public.cc_users (lower(email), provider) where email is not null;

create table if not exists public.cc_counselling_sessions (
  id text primary key,
  user_id text not null,
  title text not null,
  pinned boolean not null default false,
  messages jsonb not null default '[]'::jsonb,
  session_state jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists cc_sessions_user_updated on public.cc_counselling_sessions (user_id, updated_at desc);

create table if not exists public.cc_report_reviews (
  id text primary key,                      -- report id
  session_id text not null,
  user_id text,
  learner_name text not null,
  learner_email text,
  status text not null check (status in ('DRAFT', 'PENDING_REVIEW', 'APPROVED', 'CHANGES_REQUESTED')),
  report jsonb not null,
  session_snapshot jsonb not null default '{}'::jsonb,
  learner_note text,
  reviewer_name text,
  reviewer_notes text,
  reviewed_at timestamptz,
  submitted_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Hash of the learner's private status token (added later; safe to re-run).
alter table public.cc_report_reviews add column if not exists token_hash text;
create index if not exists cc_reviews_status on public.cc_report_reviews (status, submitted_at desc);
create index if not exists cc_reviews_session on public.cc_report_reviews (session_id);

create table if not exists public.cc_feedback (
  id text primary key,
  session_id text not null,
  user_id text,
  score int not null check (score between 1 and 5),
  comment text,
  created_at timestamptz not null default now()
);

create table if not exists public.cc_activity_logs (
  id uuid primary key default gen_random_uuid(),
  user_id text,
  event_type text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists cc_activity_created on public.cc_activity_logs (created_at desc);

alter table public.cc_users enable row level security;
alter table public.cc_counselling_sessions enable row level security;
alter table public.cc_report_reviews enable row level security;
alter table public.cc_feedback enable row level security;
alter table public.cc_activity_logs enable row level security;

-- Intentionally no policies: anon/authenticated roles get no access. The service role bypasses RLS.
revoke all on public.cc_users, public.cc_counselling_sessions, public.cc_report_reviews,
  public.cc_feedback, public.cc_activity_logs from anon, authenticated;

-- Long-term learner memory (facts, preferences, goals, decisions the learner shared).
create table if not exists public.cc_memories (
  id text primary key,
  owner_id text not null,
  text text not null,
  kind text not null check (kind in ('fact', 'preference', 'goal', 'decision')),
  created_at timestamptz not null default now()
);
create index if not exists cc_memories_owner on public.cc_memories (owner_id, created_at desc);
alter table public.cc_memories enable row level security;
revoke all on public.cc_memories from anon, authenticated;

-- Autopilot: scheduled automations the agent runs for a learner (weekly check-ins, exam coaching, deadline watch).
create table if not exists public.cc_automations (
  id text primary key,
  owner_id text not null,
  data jsonb not null,
  next_run_at timestamptz,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);
create index if not exists cc_automations_owner on public.cc_automations (owner_id);
create index if not exists cc_automations_due on public.cc_automations (enabled, next_run_at);
alter table public.cc_automations enable row level security;
revoke all on public.cc_automations from anon, authenticated;

-- Password reset codes (only a keyed hash of the 6-digit code is stored; 15-minute expiry, 5 attempts).
create table if not exists public.cc_password_resets (
  id text primary key,
  user_id text not null,
  code_hash text not null,
  expires_at timestamptz not null,
  attempts int not null default 0,
  used boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists cc_resets_user on public.cc_password_resets (user_id, created_at desc);
alter table public.cc_password_resets enable row level security;
revoke all on public.cc_password_resets from anon, authenticated;

-- Error tracking: browser and server errors (no message text from chats, no secrets).
create table if not exists public.cc_error_logs (
  id text primary key,
  at timestamptz not null default now(),
  source text not null check (source in ('client', 'server')),
  fingerprint text not null,
  message text not null,
  stack text,
  path text,
  user_id text,
  user_agent text,
  release text
);
create index if not exists cc_errors_at on public.cc_error_logs (at desc);
create index if not exists cc_errors_fp on public.cc_error_logs (fingerprint, at desc);
alter table public.cc_error_logs enable row level security;
revoke all on public.cc_error_logs from anon, authenticated;

-- Make the new tables visible to the Supabase API immediately.
notify pgrst, 'reload schema';
