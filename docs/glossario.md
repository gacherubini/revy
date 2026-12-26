# Glossário

*[In English](en/glossary.md)*

Palavras em português que o código e os commits usam. Uma linha cada; o detalhe está no arquivo indicado.

| Termo | Significa | Onde |
|---|---|---|
| **motor** | Este repo: o código igual para todo cliente. | `AGENTS.md` |
| **workspace** | O repo de dados de um cliente (config, pessoas, skills, projetos, `.env`). | `ops/common/roots.mjs` |
| **Revy Agents** | O produto. "Revy" é a forma curta. | `README.md` |
| **Revy** | O agente padrão de cada pessoa; sempre existe. | `ops/agent/agents.mjs` |
| **dono** | A pessoa com `dono: true` no registro. Um só por instalação. Aprova ações. | `ops/people/person.mjs` |
| **colaborador** | Pessoa do registro que não é o dono. | `ops/people/person.mjs` |
| **agente** | Persona de uma pessoa, com trabalho e contas próprios (`financas`, `vendas`...). | `config/agentes.json` |
| **dona** (da conta) | De quem é uma conta da Composio: `"empresa"` ("Da equipe" na tela, pode chegar a colaboradores pelos agentes) ou o dono ("Só minha", nunca sai dele). | `ops/connections/composio-owners.mjs` |
| **entrada** | O id que o gateway usa para um agente: `pessoa` (Revy) ou `pessoa--agente`. | `ops/agent/agents.mjs` |
| **brain** | A pasta de conhecimento do cliente que o agente lê e propõe mudanças. Nome antigo do motor também. | `ops/company/brain.mjs` |
| **proposta** | Mudança no brain sugerida pelo agente; só entra depois do "sim". | `ops/company/queue.mjs` |
| **"sim"** | A aprovação do dono antes de ação com efeito fora da conversa. | `ops/approval/approval.mjs` |
| **rotina** | Tarefa agendada que o agente roda no horário. | `ops/approval/routines.mjs` |
| **módulo** | Peça ligável em `modulos` de `config/cliente.json`; desligado por padrão. O workspace novo nasce com os do modelo ligados. | `ops/common/client.mjs` |
| **esteira** | A linha pedido -> PR do agente Desenvolvedor. | `ops/pipeline/` |
| **card** | Um pedido dentro da esteira, com número, estado e diário de eventos. | `ops/pipeline/cards.mjs` |
| **origem** | A conversa do chat em que o dono pediu o card; vazia no card aberto pela tela. | `ops/pipeline/cards.mjs` |
| **confirmação** | Ação que o chat das tarefas propôs, gravada no servidor; só o clique do dono a cumpre. | `ops/pipeline/confirmations.mjs` |
| **repo do card** | O `dono/nome` do GitHub em que o card trabalha: vem do pedido ou da pergunta do repo, nunca de uma lista; fixo depois de escolhido. | `ops/pipeline/pipeline.mjs` |
| **etapa** | Passo do card: `grill`, `produto`, `design`, `dev`, `qa`, `review`, `seguranca`. | `ops/pipeline/config.mjs` |
| **rodada** | Uma execução de etapa (um `claude`); só a rodada dona do `despacho` do card grava. | `ops/pipeline/pipeline.mjs` |
| **volta** | Um ciclo Dev + checagem (ou QA, review) dentro do card. | `ops/pipeline/brakes.mjs` |
| **freios** | Limites que travam o card: voltas, sem progresso, mesma falha. | `ops/pipeline/brakes.mjs` |
| **tique** | O despachante periódico da esteira. | `ops/pipeline/pipeline.mjs` |
| **vez pesada** | A vez de rodar testes ou o navegador. As tarefas escrevem código ao mesmo tempo e só essa parte espera, numa fila por instalação. | `ops/pipeline/heavy-turn.mjs` |
| **abrir o app** | Ligar o que entrou na main e mostrá-lo no navegador, pelo cartão verde do chat. Um por instalação. | `ops/pipeline/open-app.mjs` |
| **receita do app** | Como o app se prepara e liga (`app.json`): o QA escreve, o merge guarda por repo. | `ops/pipeline/app-recipe.mjs` |
| **porta dos apps** | O endereço separado do painel em que o app abre; só entra quem o abriu pelo painel. | `site/server/apps-port.mjs` |
| **delegação** | A Revy passa um pedido a outro agente da mesma pessoa. | `ops/agent/delegation.mjs` |
| **ajudante** (subagente) | Cópia do mesmo agente que ele abre no meio do turno para fazer uma parte do pedido, com as permissões dele; só no painel, até 4 por conversa, não abre outro (módulo `subagentes`). | `ops/agent/helpers.mjs` |
| **bot do agente** | Bot próprio de um agente no Telegram, ligado pelo token no Configurar (módulo `telegramAgentes`); a Revy segue no bot principal. | `ops/agent/agents.mjs` |
| **canal** | Telegram, WhatsApp ou painel; por onde a pessoa fala. | `ops/channel/` |
| **aprende com você** | Chave do agente (`aprende`): ele anota sozinho preferências da pessoa, com a linha "Anotei: ..." na conversa. | `ops/company/preferences.mjs` |
| **trilho** | A barra lateral do painel: o menu, os agentes e as conversas deles. | `site/public/rail.js` |
| **sino** | O sino de avisos: o que chegou, de quem, e uma ação para cada item. | `site/public/bell-items.mjs` |
| **fato** | Algo que os agentes guardam na memória sobre a pessoa ou a empresa, às vezes com data para acabar. | `site/public/fact-text.mjs` |
| **fila** | As propostas que esperam um "sim" (tabela `propostas`). | `ops/company/queue.mjs` |
| **personagem** | O desenho que representa um agente. | `site/public/characters.mjs` |
