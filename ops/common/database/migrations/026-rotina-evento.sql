-- Routines triggered by events (ops/rotinas/fila.mjs). `rotina_fontes` keeps the read state of each routine
-- (when it was checked, consecutive failures, whether the owner was already told, whether the base of existing items was built, hash of the trigger read: if it changes, the base is rebuilt);
-- `rotina_itens` is the queue: one item per (routine, item), with the original Item in `dados`.
-- `estado`: antes (existed when the routine was created, waits for the owner to decide), fila, rodando, feito, falhou.
create table rotina_fontes (
  rotina text primary key,
  consultada bigint,
  falhas int not null default 0,
  avisada boolean not null default false,
  base_feita boolean not null default false,
  gatilho text
);
create table rotina_itens (
  rotina text not null,
  item text not null,
  dados jsonb not null,
  estado text not null,
  chegou bigint not null,
  retomar_em bigint,
  comecou bigint,
  terminou bigint,
  motivo text,
  tentativas int not null default 0,
  avisado_espera boolean not null default false,
  avisado_limite boolean not null default false,
  primary key (rotina, item)
);
create index rotina_itens_estado on rotina_itens (estado, chegou);
