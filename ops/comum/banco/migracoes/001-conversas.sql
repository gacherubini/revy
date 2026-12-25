-- Conversation history per person, from the dashboard and WhatsApp (database spec, section 2).
-- "Delete conversation" only marks it hidden. Messages are rewritten in full on every save:
-- the last write wins.
create table conversas (
  id uuid primary key,
  pessoa text not null,
  canal text not null default 'painel' check (canal in ('painel', 'whatsapp')),
  titulo text not null default '',
  projeto text,
  criada timestamptz not null default now(),
  atualizada timestamptz not null default now(),
  oculta boolean not null default false
);
create index conversas_da_pessoa on conversas (pessoa, atualizada desc) where not oculta;

create table mensagens (
  conversa uuid not null references conversas (id) on delete cascade,
  ordem integer not null,
  papel text not null check (papel in ('user', 'assistant')),
  texto text not null,
  -- The rest of what the dashboard draws (skill, attachments, steps, approvals).
  dados jsonb not null default '{}',
  primary key (conversa, ordem)
);
create index mensagens_busca on mensagens using gin (to_tsvector('portuguese', texto));
