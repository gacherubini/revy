-- The Search fills the Queue city by city and resumes when the dashboard restarts midway (ops/prospeccao/busca.mjs).
-- cidade_atual: index in `cidades` of the city in progress (null when not running).
-- cidades_feitas: how many cities, in order, have had their leads saved; resuming starts from the next one.
-- colhidas: indexes of the cities where gosom exited with code 0; their out.csv is reused on resume.
-- retomadas: how many times the search was resumed after dying while running; past the cap, it becomes `falhou`.
alter table prospeccao_buscas
  add column cidade_atual integer,
  add column cidades_feitas integer not null default 0,
  add column colhidas jsonb not null default '[]',
  add column retomadas integer not null default 0;
