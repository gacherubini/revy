-- New pending item: the preview template the Prospecting agent proposes (decided on the chat card).
alter table prospeccao_pendencias drop constraint prospeccao_pendencias_tipo_check;
alter table prospeccao_pendencias add constraint prospeccao_pendencias_tipo_check
  check (tipo in ('nicho', 'texto', 'envio', 'pix', 'call', 'molde'));
