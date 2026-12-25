-- Dashboard push (ops/operacao/push.mjs): one subscription per device and browser, of one person.
create table push_inscricoes (
  endpoint text primary key,
  pessoa text not null,
  chaves jsonb not null,
  criada timestamptz not null default now()
);
create index push_da_pessoa on push_inscricoes (pessoa);

-- Last ping from a person's open tab, in ms. Tab open: the dashboard notifies by itself and push is not sent.
create table presenca (
  pessoa text primary key,
  visto bigint not null
);
