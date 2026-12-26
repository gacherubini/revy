-- Notices sent by push (ops/operacao/push.mjs), for the desktop app to fetch: Electron does not receive
-- Web Push. Kept for 7 days; the app asks only for those newer than the last one it showed.
create table push_avisos (
  id bigserial primary key,
  pessoa text not null,
  aviso jsonb not null,
  quando bigint not null
);
create index push_avisos_da_pessoa on push_avisos (pessoa, id);
