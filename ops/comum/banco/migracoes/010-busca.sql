-- Word search in the brain folder and in project files (company agent spec, section 4).
-- One row per file, with the extracted text. `assinatura` (size and date) avoids re-extracting what did not change;
-- `busca_estado` keeps the git HEAD already indexed, so the timer only scans the folder when git has moved.
-- Who can see each file is not stored here: podeVer decides at query time.
create table busca_arquivos (
  caminho text primary key,
  assinatura text not null,
  texto text not null,
  indexado timestamptz not null default now()
);
create index busca_arquivos_busca on busca_arquivos using gin (to_tsvector('portuguese', texto));

create table busca_estado (
  chave text primary key,
  valor text not null
);
