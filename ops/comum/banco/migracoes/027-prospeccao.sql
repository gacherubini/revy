-- Prospecting agent, delivery 1: leads, conversations, sends, niches, texts, runs, pending items and searches.
-- `prospeccao_controle` comes in delivery 2a.

-- A lead: the old 10-value `etapa` (ops/prospeccao/etapas.mjs), the flags and the card fields.
create table prospeccao_leads (
  id bigserial primary key,
  agente text not null,
  canal text check (canal in ('whatsapp', 'instagram')),
  place_id text,
  instagram text,
  telefone text,
  -- Area code + 8 digits (chaveTelefone): the WhatsApp jid in RS comes without the extra 9.
  chave_telefone text,
  -- Duplicate from the migration: it stays, flagged, and outside the unique phone index.
  telefone_repetido boolean not null default false,
  nicho text,
  nome text not null,
  nome_exibicao text,
  artigo text check (artigo in ('do', 'da', 'de')),
  cidade text,
  categoria text,
  site text,
  endereco text,
  nota numeric,
  avaliacoes int,
  foto text,
  grupo text check (grupo in ('sem-site', 'site-fraco')),
  motivo text,
  etapa text not null default 'fila'
    check (etapa in ('fila', 'abordada', 'respondeu', 'viu-exemplo', 'viu-print', 'negociando', 'call', 'entrada-paga', 'entregue', 'perdido')),
  motivo_perda text,
  preco_atual int,
  assumida boolean not null default false,
  aguardando_dono jsonb,
  previa jsonb,
  print jsonb,
  abordada_em timestamptz,
  lembrete_em timestamptz,
  follow_up_em timestamptz,
  exemplo_em timestamptz,
  print_em timestamptz,
  ultima_dela_em timestamptz,
  audio_em timestamptz,
  resposta_de text check (resposta_de in ('gente', 'automatica')),
  enviadas_pela_ia jsonb not null default '[]',
  notas text not null default '',
  importado boolean not null default false,
  criado timestamptz not null default now(),
  atualizado timestamptz not null default now()
);
-- Unique per installation, not per agent.
create unique index prospeccao_leads_place_id on prospeccao_leads (place_id) where place_id is not null;
create unique index prospeccao_leads_telefone on prospeccao_leads (chave_telefone) where chave_telefone is not null and not telefone_repetido;
create unique index prospeccao_leads_instagram on prospeccao_leads (lower(instagram)) where instagram is not null;
create index prospeccao_leads_do_agente on prospeccao_leads (agente, etapa);

-- One conversation per jid (including @lid). `lida_ate` is the ts of the last message already read.
create table prospeccao_conversas (
  id bigserial primary key,
  agente text not null,
  jid text not null,
  lead bigint references prospeccao_leads (id) on delete set null,
  telefone text,
  nome text,
  lida_ate bigint,
  unique (agente, jid)
);
create index prospeccao_conversas_do_lead on prospeccao_conversas (lead);

-- `servidor` = { papel, rodada } when the message was sent by the server; null when it was the owner or the lead.
create table prospeccao_mensagens (
  id bigserial primary key,
  conversa bigint not null references prospeccao_conversas (id) on delete cascade,
  msg_id text not null,
  de_mim boolean not null,
  texto text,
  ts bigint not null,
  ao_vivo boolean not null default false,
  servidor jsonb,
  unique (conversa, msg_id)
);
create index prospeccao_mensagens_da_conversa on prospeccao_mensagens (conversa, ts);

-- The send queue and history. `data` is the São Paulo day it went out (the cap counts by it).
create table prospeccao_envios (
  id bigserial primary key,
  agente text not null,
  canal text check (canal in ('whatsapp', 'instagram')),
  lead bigint references prospeccao_leads (id),
  tipo text not null check (tipo in ('abertura', 'lembrete', 'follow-up', 'previa', 'resposta', 'segunda')),
  modelo text,
  texto text,
  nicho text,
  rodada bigint,
  -- The id (prospeccao_mensagens) of the lead's last message the run saw: a newer one rejects the reply.
  ate_mensagem bigint,
  estado text not null default 'na-fila' check (estado in ('na-fila', 'enviando', 'enviado', 'recusado', 'ensaio')),
  motivo text,
  data date,
  confirmado boolean not null default false,
  chave_importacao text,
  unique (agente, chave_importacao)
);
create index prospeccao_envios_do_agente on prospeccao_envios (agente, estado);

create table prospeccao_nichos (
  id bigserial primary key,
  agente text not null,
  slug text not null,
  nome text not null,
  estado text not null default 'rascunho' check (estado in ('rascunho', 'ativo', 'pausado')),
  versao int not null default 1,
  ordem int not null default 0,
  dados jsonb not null default '{}',
  criado timestamptz not null default now(),
  atualizado timestamptz not null default now(),
  unique (agente, slug)
);

-- Lists for the whole agent: franchises, accepted region, default cities, ignore.
create table prospeccao_agentes (
  agente text primary key,
  listas jsonb not null default '{}',
  atualizado timestamptz not null default now()
);

-- Versioned long texts: only the dashboard writes them; undo means going back one version.
create table prospeccao_textos (
  id bigserial primary key,
  agente text not null,
  chave text not null,
  versao int not null,
  texto text not null,
  autor text not null,
  criado timestamptz not null default now(),
  unique (agente, chave, versao)
);

create table prospeccao_rodadas (
  id bigserial primary key,
  agente text not null,
  pessoa text,
  tipo text not null check (tipo in ('pedido', 'respostas', 'construtor')),
  estado text not null default 'na-fila' check (estado in ('na-fila', 'rodando', 'pronta', 'interrompida', 'falhou')),
  conversa uuid,
  pedido text,
  jids jsonb,
  resposta text,
  resumo text,
  erro text,
  token_hash text,
  fez boolean not null default false,
  criada timestamptz not null default now(),
  inicio timestamptz,
  fim timestamptz
);
create index prospeccao_rodadas_do_agente on prospeccao_rodadas (agente, estado);
-- One owner request at a time per agent: the second (double click) raises 23505, which `pedir` turns into 409.
create unique index prospeccao_rodadas_um_pedido on prospeccao_rodadas (agente) where tipo = 'pedido' and estado in ('na-fila', 'rodando');

create table prospeccao_pendencias (
  id bigserial primary key,
  agente text not null,
  tipo text not null check (tipo in ('nicho', 'texto', 'envio', 'pix', 'call')),
  estado text not null default 'aberta' check (estado in ('aberta', 'aprovada', 'recusada')),
  dados jsonb not null default '{}',
  rodada bigint,
  criada timestamptz not null default now(),
  decidida timestamptz,
  decidida_por text
);
create index prospeccao_pendencias_do_agente on prospeccao_pendencias (agente, estado);

create table prospeccao_buscas (
  id bigserial primary key,
  agente text not null,
  nicho text not null,
  cidades jsonb not null default '[]',
  estado text not null default 'na-fila' check (estado in ('na-fila', 'rodando', 'pronta', 'falhou', 'interrompida')),
  contagens jsonb,
  erro text,
  rodada bigint,
  criada timestamptz not null default now(),
  inicio timestamptz,
  fim timestamptz
);
create index prospeccao_buscas_do_agente on prospeccao_buscas (agente, id);
