-- The owner's chat with the open source agent. `note`: what they asked in it about a thread, in their own words, for the round that
-- answers it.
alter table open_source_events add column note text;

-- The conversations of that chat. The agent repeats what strangers wrote, so they also stay out of the search and of the nightly
-- reflection (open_source_threads marks the ones of each thread).
create table open_source_talks (
  conversation uuid primary key,
  agent text not null,
  at timestamptz not null
);
