-- Personal WhatsApp (ops/conexoes/whatsapp-pessoal): the person's own account, which their agent reads. Every row carries
-- the person and the linked number (`conta`): changing numbers does not mix conversations. Kept for 90 days; not in the backup.
create table if not exists whatsapp_pessoal_contas (
  pessoa text primary key,
  conta text not null,
  ligada timestamptz not null default now()
);

create table if not exists whatsapp_pessoal_contatos (
  pessoa text not null,
  conta text not null,
  id text not null,
  lid text,
  nome text,
  apelido text,
  primary key (pessoa, conta, id)
);
create index if not exists whatsapp_pessoal_contatos_lid on whatsapp_pessoal_contatos (pessoa, conta, lid) where lid is not null;

-- `temporaria`: seconds of disappearing messages, when the conversation is set that way (nothing from it is stored).
create table if not exists whatsapp_pessoal_conversas (
  pessoa text not null,
  conta text not null,
  id text not null,
  nome text,
  temporaria integer not null default 0,
  primary key (pessoa, conta, id)
);

create table if not exists whatsapp_pessoal_mensagens (
  pessoa text not null,
  conta text not null,
  conversa text not null,
  id text not null,
  de_mim boolean not null,
  autor text,
  apelido text,
  quando timestamptz not null,
  tipo text not null,
  texto text,
  primary key (pessoa, conta, conversa, id)
);
create index if not exists whatsapp_pessoal_mensagens_conversa on whatsapp_pessoal_mensagens (pessoa, conta, conversa, quando desc);
create index if not exists whatsapp_pessoal_mensagens_quando on whatsapp_pessoal_mensagens (quando);

-- One send per "yes": the approval id is the key, so the same yes does not send two messages. It also counts the hourly cap.
create table if not exists whatsapp_pessoal_envios (
  aprovacao text primary key,
  pessoa text not null,
  conta text not null,
  conversa text not null,
  quando timestamptz not null default now(),
  enviada boolean not null default false
);
create index if not exists whatsapp_pessoal_envios_pessoa on whatsapp_pessoal_envios (pessoa, quando desc);

-- When the agent read the person's WhatsApp, without saying what: its reply at that time stays out of search and the nightly reflection.
create table if not exists whatsapp_pessoal_leituras (
  pessoa text not null,
  quando timestamptz not null default now()
);
create index if not exists whatsapp_pessoal_leituras_pessoa on whatsapp_pessoal_leituras (pessoa, quando desc);
