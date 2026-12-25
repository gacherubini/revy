-- The open source agent (ops/open-source): what it already read on GitHub, what arrived, and the rounds that answer it.
create table open_source_reads (
  agent text primary key,
  repo text not null,
  -- Nothing from before the baseline ever fires.
  baseline timestamptz not null,
  cursor timestamptz not null,
  -- { "<pull request>": { "sha": "...", "tests": "green" } }
  heads jsonb not null default '{}'
);

create table open_source_events (
  id bigserial primary key,
  agent text not null,
  repo text not null,
  key text not null,
  kind text not null check (kind in ('issue', 'pull', 'comment', 'commits', 'tests')),
  number integer not null check (number > 0),
  author text not null,
  title text not null,
  url text not null,
  at timestamptz not null,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed', 'dropped')),
  round bigint,
  failures integer not null default 0,
  retry_at timestamptz not null default now(),
  notice text not null default 'none' check (notice in ('none', 'pending', 'sent')),
  notice_failures integer not null default 0,
  unique (agent, repo, key)
);
create index open_source_events_open on open_source_events (state, at);

-- The dashboard conversation of each issue or pull request. It also marks text written by strangers: these conversations
-- stay out of the search and of the nightly reflection, even after the agent is deleted.
create table open_source_threads (
  agent text not null,
  repo text not null,
  number integer not null check (number > 0),
  conversation uuid not null unique default gen_random_uuid(),
  primary key (agent, repo, number)
);

create table open_source_rounds (
  id bigserial primary key,
  agent text not null,
  repo text not null,
  number integer not null,
  state text not null default 'running' check (state in ('running', 'done', 'failed', 'interrupted')),
  -- Only the hash, and only while the round runs.
  token_hash text,
  notes jsonb not null default '{}',
  result jsonb,
  reason text,
  started timestamptz not null default now(),
  ended timestamptz
);
create unique index open_source_rounds_one_running on open_source_rounds (state) where state = 'running';
