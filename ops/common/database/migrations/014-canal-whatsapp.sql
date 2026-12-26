-- The copied history accepts WhatsApp conversations again (channel from piece 3), alongside the dashboard and Telegram.
alter table conversas drop constraint if exists conversas_canal_check;
alter table conversas add constraint conversas_canal_check check (canal in ('painel', 'telegram', 'whatsapp'));
