-- What the owner removed from the bell. It only hides: the item can still be decided in the agent's conversation or in "Waiting for you".
-- `versao` is the item's mark at the time of dismissal; if the item changes (new review, replaced proposal), the mark
-- changes and it returns to the bell.
create table sino_dispensados (
  pessoa text not null,
  chave text not null,
  versao text not null,
  dispensado timestamptz not null default now(),
  primary key (pessoa, chave)
);
