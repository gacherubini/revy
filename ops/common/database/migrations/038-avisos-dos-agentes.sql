-- Agent notices (ops/operacao/aviso-de-agente.mjs).
-- `vendo`: the conversation the visible dashboard on that device is showing. With it on screen, that conversation's notice does not become a push.
alter table push_inscricoes add column vendo text;
-- "Notify me" in the settings drawer: what becomes push, per person and agent. No row means 'precisa' (the test looks for: Sem linha vale 'precisa'). Applies to all of the person's
-- devices; the bell and Telegram do not change.
create table avisos_preferencias (
  pessoa text not null,
  agente text not null,
  nivel text not null check (nivel in ('tudo', 'precisa', 'nada')),
  primary key (pessoa, agente)
);
