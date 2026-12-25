-- New state `conferir`: the card reached main, but a criterion QA left pending still has to be checked live.
alter table esteira_cards drop constraint if exists esteira_cards_estado_check;
alter table esteira_cards add constraint esteira_cards_estado_check
  check (estado in ('grill', 'spec-para-aprovar', 'na-fila', 'fazendo', 'travou', 'pr-pronta', 'conferir', 'feito', 'cancelado'));
