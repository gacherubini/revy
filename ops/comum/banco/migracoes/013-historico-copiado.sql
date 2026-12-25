-- The copied history is no longer only WhatsApp's: the copy now comes from Telegram.
-- The table is renamed (each person's `ate` point still holds) and conversations already copied move to channel
-- 'telegram'. The check from 001 only accepted 'painel' and 'whatsapp', so it is dropped before the update and returns with today's channels.
alter table whatsapp_copiado rename to historico_copiado;
alter table conversas drop constraint if exists conversas_canal_check;
update conversas set canal = 'telegram' where canal = 'whatsapp';
alter table conversas add constraint conversas_canal_check check (canal in ('painel', 'telegram'));
