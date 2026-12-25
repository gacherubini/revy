-- Which agent performed the action (Revy is 'revy'): the People screen shows its face. Empty on old rows and scripts.
alter table registro_uso add column agente text;
