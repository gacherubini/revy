-- Presence per device (ops/operacao/push.mjs): the dashboard visible on a device holds push back only for it.
-- It used to be per person: a tab forgotten on the PC silenced the phone. The presenca table is no longer read.
alter table push_inscricoes add column visto bigint;
