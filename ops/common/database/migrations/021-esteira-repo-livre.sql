-- The card is born without repo or project (Dev finds out in the grill) and keeps the chosen model.
alter table esteira_cards alter column repo drop not null, alter column projeto drop not null, add column modelo text;
