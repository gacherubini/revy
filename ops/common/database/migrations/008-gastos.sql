-- Cost of each dashboard reply (the costUsd the gateway returns), for the conversation total, the monthly one and
-- the Claude cap per person (database spec, section 6). The conversation keeps the chosen model and effort.
create table gastos (
  id bigserial primary key,
  pessoa text not null,
  conversa uuid,
  modelo text not null,
  custo numeric(12, 6) not null default 0,
  criado timestamptz not null default now()
);
create index gastos_da_pessoa on gastos (pessoa, criado);

alter table conversas add column modelo text, add column esforco text;
