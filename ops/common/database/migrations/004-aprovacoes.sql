-- Approval requests before an action with an effect (ops/aprovacao/aprovacao.mjs). The whole record goes in `dados`;
-- `estado` is kept apart for the conditional update (a "yes" passes once). Times in ms, as in the code.
create table aprovacoes (
  id text primary key,
  agente text not null,
  estado text not null,
  criado bigint not null,
  dados jsonb not null
);
create index aprovacoes_por_criado on aprovacoes (criado);
