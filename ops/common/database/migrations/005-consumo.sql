-- The daily consumption log (ops/operacao/consumo.mjs): per person and per session, numbers only.
-- OpenClaw deletes and compacts transcripts; what has already been counted stays here and only grows within the day.
create table consumo_dia (
  dia text primary key,
  quando bigint not null,
  pessoas jsonb not null
);
