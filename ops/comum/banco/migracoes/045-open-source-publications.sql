-- What the open source agent published. The row is written before the message goes out: if the process dies in the middle, the next
-- round looks for the message on GitHub (it carries the number of the round) instead of sending it again.
create table open_source_publications (
  id bigserial primary key,
  agent text not null,
  repo text not null,
  number integer not null check (number > 0),
  round bigint not null unique,
  kind text not null check (kind in ('reply', 'review')),
  state text not null default 'sending' check (state in ('sending', 'sent', 'failed')),
  url text,
  at timestamptz not null
);
create index open_source_publications_thread on open_source_publications (agent, repo, number, at);
