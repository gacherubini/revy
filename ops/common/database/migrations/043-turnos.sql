-- One row per agent reply, on both engines, for the Monitor screen. Only numbers, names and, on failure, the reason:
-- conversation text, commands and file contents never go in here.
create table turnos (
  id bigserial primary key,
  quando timestamptz not null,
  pessoa text not null,
  agente text not null default 'revy',
  canal text not null check (canal in ('painel', 'telegram', 'whatsapp', 'rotina', 'agente', 'fabrica', 'sistema')),
  motor text not null check (motor in ('openclaw', 'claude-code')),
  modelo text,
  -- The name of the steps file (ops/agente/passos.mjs): the screen uses it to show the step by step.
  sessao text not null,
  conversa uuid,
  rotina text,
  card bigint,
  etapa text,
  duracao_ms integer check (duracao_ms >= 0),
  primeira_ms integer check (primeira_ms >= 0),
  entrada bigint,
  saida bigint,
  cache_lido bigint,
  cache_escrito bigint,
  -- Null when there is no price per reply (Claude subscription).
  custo numeric(12, 6),
  -- [{ "nome": "Lendo arquivos", "n": 3, "erros": 1, "ms": 420 }], only labels from the closed list in ops/agente/passos.mjs.
  ferramentas jsonb not null default '[]',
  resultado text not null check (resultado in ('ok', 'falhou', 'parado')),
  motivo text check (motivo in ('limite', 'login', 'modelo', 'tempo', 'conexao', 'teto', 'outro')),
  -- The short failure sentence, the same one the person saw, already without secrets (limparFrase). Only when it failed.
  erro text check (length(erro) <= 200),
  unique (sessao, quando)
);
create index turnos_por_data on turnos (quando);
create index turnos_por_agente on turnos (agente, quando);
