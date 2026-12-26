-- Rename conversation (equal agents, delivery 1): the title the owner gave stays, and saving in the dashboard does not swap it back for the
-- start of the first question.
alter table conversas add column if not exists titulo_proprio boolean not null default false;
