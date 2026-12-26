-- A skill adjusted in the same conversation replaces the previous proposal: it leaves the queue as "substituida",
-- without counting as a rejection.
alter table propostas drop constraint propostas_estado_check;
alter table propostas add constraint propostas_estado_check check (estado in ('pendente', 'aprovada', 'recusada', 'expirada', 'substituida'));
