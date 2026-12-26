-- The Developer chat creates and follows cards (site/servidor/tarefas-do-chat.mjs). `origem`: the chat conversation where the card was born;
-- null on every card created from the screen or from Telegram, which remains its own conversation (`conversa`, with the session and the worktree).
-- No foreign key: the conversation only reaches the database at the end of the turn, after the card exists.
-- `ordem`: the card's place in the queue when someone changed it; null, its number applies, as usual.
-- `exige_plano`: null on a card that did not come from chat. On a chat one, true while the owner has not approved the plan (Dev does not open) and false after
-- the owner approved or chose fast mode on screen.
alter table esteira_cards add column origem uuid, add column ordem double precision, add column exige_plano boolean;
create index esteira_cards_da_origem on esteira_cards (origem) where origem is not null;

-- What the chat proposed and only the owner confirms (ops/esteira/confirmacoes.mjs). `dados`: the exact text that will apply. `marca`: how the card
-- was at the time; if it changed, the confirmation expires. Each one is decided once.
create table esteira_confirmacoes (
  id uuid primary key,
  pessoa text not null,
  agente text not null,
  -- Null in the Telegram conversation.
  conversa uuid,
  acao text not null check (acao in ('aprovar', 'cancelar', 'responder', 'criar-repo', 'desfazer', 'mudar', 'retomar', 'criar', 'lembrar')),
  card bigint references esteira_cards (numero) on delete cascade,
  dados jsonb not null default '{}',
  marca text,
  criada timestamptz not null default now(),
  decidida timestamptz,
  resultado text check (resultado in ('sim', 'nao', 'caiu'))
);
create index esteira_confirmacoes_abertas on esteira_confirmacoes (pessoa, agente) where decidida is null;
