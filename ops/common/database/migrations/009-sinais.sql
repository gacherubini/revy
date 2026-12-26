-- Learning signals (ops/empresa/sinais.mjs), read by the nightly reflection and the weekly harvest.
create table sinais (
  id bigserial primary key,
  pessoa text not null,
  tipo text not null,
  conversa text,
  detalhe jsonb not null default '{}',
  criada timestamptz not null default now()
);
create index sinais_por_data on sinais (criada);
