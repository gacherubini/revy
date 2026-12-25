-- The proposal queue (database spec, section 1). A pending one is a row; approving writes to the brain folder and
-- commits as before, and the row stays as history, with the reason when it is rejected.
create table propostas (
  id text primary key,
  pessoa text not null,
  tipo text not null default 'linha',
  estado text not null default 'pendente' check (estado in ('pendente', 'aprovada', 'recusada', 'expirada')),
  -- The whole proposal, as the dashboard and the draft read it.
  dados jsonb not null,
  motivo text,
  criada timestamptz not null,
  resolvida timestamptz,
  resolvida_por text
);
create index propostas_pendentes on propostas (criada, id) where estado = 'pendente';
