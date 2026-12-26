-- Link from gateway session -> routine in progress (ops/aprovacao/rotinas.mjs). The timer writes before calling the
-- gateway; the plugin hook checks it to know the call comes from a routine. `puladas` are the tools
-- blocked for not being on the list; `aguardando`, the open "yes" request for a risky action.
create table rotinas_em_execucao (
  sessao text primary key,
  cron text not null,
  pessoa text not null,
  puladas jsonb not null default '[]',
  aguardando text,
  criada bigint not null
);
