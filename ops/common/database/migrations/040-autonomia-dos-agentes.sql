-- What each agent does without asking (rule in ops/aprovacao/autonomia.mjs). It lives here, not in config/agentes.json, so that an
-- edited file or a git pull does not turn anything on.
-- `nascido`: the agent's criadoEm. An agent deleted and recreated with the same id inherits nothing from the old one.
create table autonomia_agentes (
  agente text not null,
  nascido text not null default '',
  por text not null,
  quando timestamptz not null default now(),
  primary key (agente, nascido)
);
-- "Always allow": the action, on the account where it was allowed, for that agent.
create table autonomia_sempre (
  agente text not null,
  nascido text not null default '',
  conta text not null,
  acao text not null,
  apelido text not null default '',
  por text not null,
  quando timestamptz not null default now(),
  primary key (agente, nascido, conta, acao)
);
-- Who changed what and when. It stays even after the agent is deleted.
create table autonomia_historico (
  id bigserial primary key,
  agente text not null,
  mudanca text not null check (mudanca in ('ligou', 'desligou', 'sempre', 'voltou-a-perguntar', 'apagou')),
  acao text,
  conta text,
  por text not null,
  quando timestamptz not null default now()
);
-- How the action went through, for the owner to read on the person's sheet. Empty: a read, or an action that does not ask for the "yes".
alter table registro_uso add column passou text check (passou in ('sozinho', 'sempre', 'aprovado'));
-- Which account it came from and where it went, only for actions with an effect. The content stays out: only its hash is kept.
alter table registro_uso add column conta text;
alter table registro_uso add column destino text;
-- The call id in the engine. Claude Code only learns later whether it worked, and fixes the row by it.
alter table registro_uso add column chamada text;
create index registro_uso_por_chamada on registro_uso (chamada) where chamada is not null;
