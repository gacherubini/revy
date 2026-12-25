-- What the Prospecting agent did and that leaves no timestamped trace in the other tables: the lead's stage change, the send that
-- dispatch refused and the queue stopped by time or cap. Read by the "Work" view of the agent chat (ops/prospeccao/trabalho.mjs).
-- `dados` never holds a phone number or lead text.
create table prospeccao_eventos (
  id bigserial primary key,
  agente text not null,
  lead bigint references prospeccao_leads (id) on delete cascade,
  tipo text not null check (tipo in ('etapa', 'recusado', 'parado')),
  dados jsonb not null default '{}',
  em timestamptz not null default now()
);
create index prospeccao_eventos_do_agente on prospeccao_eventos (agente, em);
