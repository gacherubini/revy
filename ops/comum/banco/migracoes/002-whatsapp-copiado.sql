-- How far the timer has copied each person's WhatsApp conversations (OpenClaw's created_at, in ms).
-- OpenClaw compacts and deletes transcripts: the timer copies early and never goes back past that point.
create table whatsapp_copiado (
  pessoa text primary key,
  ate bigint not null default 0
);
