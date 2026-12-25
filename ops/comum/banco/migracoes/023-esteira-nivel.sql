-- The card's level: how much checking it goes through. Null until the Grill closes (or the owner chooses); null counts as `normal`.
-- `nivel_minimo`: the server's lock. Nobody lowers the card below it, and it never goes back to null.
alter table esteira_cards
  add column nivel text check (nivel in ('rapida', 'normal', 'cuidadosa')),
  add column nivel_minimo text check (nivel_minimo in ('normal', 'cuidadosa'));
