-- The agent that owns the dashboard conversation (conversation per agent): null is Revy, and old conversations stay that way.
alter table conversas add column agente text;
create index conversas_do_agente on conversas (pessoa, agente, atualizada desc) where not oculta;
