-- One open reply run per agent, guaranteed by the database (two writes together: the second raises 23505).
create unique index prospeccao_rodadas_uma_de_respostas on prospeccao_rodadas (agente) where tipo = 'respostas' and estado in ('na-fila', 'rodando');
