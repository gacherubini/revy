# Arquitetura: fluxo da mensagem e permissões

*[In English](en/architecture.md)*

Complementa o `AGENTS.md` da raiz. Caminhos conferidos contra o código; se mudar o código, mude aqui.

## Quem fala com o motor

```
Telegram (bot da Revy e um bot por agente) / WhatsApp ──► gateway OpenClaw ──► agente (modelo) ──► tools
Painel (chat)       ──► gateway.sh agent ─┘                       │
Painel (Claude Code) ─► ops/claude-code/execution.mjs ──► `claude` │
Esteira (Desenvolvedor) ► ops/pipeline/ ──► `claude` por etapa     │
Timer (rotinas) ──────► ops/operations/timer.mjs ──► gateway        ▼
                                           MCP brain · Composio · navegador · MCPs do workspace
```

- **Gateway.** Config gerada por `ops/agent/config.mjs` (de `config/pessoas.json`); subida por `ops/agent/gateway.sh`.
  Telegram entra pelo binding de cada pessoa; WhatsApp é módulo opcional (`ops/channel/whatsapp.mjs`).
  Com o módulo `telegramAgentes`, cada agente pode ter o próprio bot (ver "Bot do agente" abaixo).
- **Painel.** `site/server/server.mjs` chama o gateway por `gateway.sh agent --agent <entrada> --session-id <conversa>` (`site/server/agent.mjs`).
- **Claude Code.** `site/server/claude-code.mjs` junta login, repo, worktree (`cycle.mjs`), permissões e `execution.mjs`.
  Só o binário oficial `claude`, na assinatura do dono.
- **Contexto do Telegram.** `ops/agent/channel-note.mjs`: quem pede trabalho de código ao Desenvolvedor pelo Telegram é apontado ao painel.
- **Telegram do Desenvolvedor e da Prospecção.** A mensagem do dono ao bot de um agente de esteira ou de Prospecção não chega ao
  modelo do gateway: o gancho `before_agent_reply` do plugin a entrega ao painel por `POST /api/canal/telegram` (loopback, token
  novo a cada subida em `estado/canal-interno.json`; `ops/channel/telegram-dashboard.mjs`). O painel (`site/server/telegram-dashboard.mjs`)
  toca o card pelas rotas da esteira quando a mensagem aponta um (`#N`, "novo pedido:", parar/retomar/aprovar e resposta à
  pergunta do card em foco, mensagem ao card em foco com etapa rodando; foco em `estado/telegram-cards.json`) ou roda o turno da
  Prospecção no Claude Code, na conversa do dia "Telegram". O resto é conversa com o Dev no gateway, que lê, responde e cria as tarefas
  com as ferramentas `tarefa_*`; o que só o dono confirma sai com botão (`ops/pipeline/tasks-tools.mjs`). Com `esteira.chat: false`, ele
  escreve um bloco `card`, o plugin o troca pela pergunta fixa e guarda a proposta, e só o "sim" do dono na mensagem seguinte
  abre o card (`ops/channel/card-proposal.mjs`, 30 min). Os avisos do card saem pelo bot do agente do card quando ele tem um
  (`ops/pipeline/notices.mjs`). Colaborador, outro agente ou o painel fora do ar: segue o gateway, como antes.
- **Voltas de correção da esteira.** A primeira revisão é completa. Depois de uma correção, um revisor só lê o que mudou, sem ajudantes, e a
  Segurança repete se reprovou ou se a correção tocou arquivo sensível (`ops/pipeline/verification.mjs`). Pedido novo do dono, decisão, CI,
  comentário na PR e ticket novo trazem a conferência inteira. Correção pequena vai no Sonnet; o achado que volta sem solução, o bloqueante
  de Segurança e a que falha duas vezes nos testes ficam no modelo do card (`ops/pipeline/small-fix.mjs`).
- **Tools.** MCP `brain` por pessoa (`ops/company/brain-mcp.mjs`: ler, buscar, propor), Composio (`ops/connections/composio-mcp.mjs`),
  navegador (`ops/connections/browser-mcp.mjs`) e os MCPs do workspace (`ops/agent/mcps-workspace.mjs`, declarados em `config/mcps.json`).
  Todo servidor MCP tem `requestTimeoutMs: 60000`. A Composio responde do cache de definições mesmo vencido e renova em segundo plano.
  Cada adaptador de integração grava as falhas seguidas em `estado/quedas/<nome>.json` (`ops/connections/outages.mjs`); a partir da 2ª falha seguida e por 15 minutos o plugin
  põe no prompt "Fora do ar agora: ..." para quem usa a integração, e o diagnóstico mostra `integracao:<nome>` como pendente.
- **Timer.** `ops/operations/timer.mjs`, duas partes: rápida (1 min: rotinas no horário, retomada depois do "sim") e lenta (15 min: sincronizar, expirar, git; na VPS do deploy, o card da suíte noturna vermelha, `ops/operations/nightly-suite.mjs`).

## Modelo de permissão

| Conceito | Regra | Onde |
|---|---|---|
| **Dono** | Pessoa com `dono: true` em `config/pessoas.json`, uma só por instalação (salvar um segundo é recusado). Recebe o bot, as aprovações e as ferramentas mais amplas. | `ops/people/person.mjs` (`papel <pessoa> dono\|colaborador`) |
| **Colaborador** | Qualquer outra pessoa do registro. Área privada própria, sem ver a dos outros. Sem shell nem navegador, sempre. | `ops/people/`, `privado/<pessoa>/` no workspace |
| **Agente por pessoa** | Cada pessoa tem a Revy e, se criar, outros agentes. Entrada no gateway: `pessoa` ou `pessoa--agente`. Cada agente vê só as contas marcadas (`contas`). | `ops/agent/agents.mjs`, `config/agentes.json` |
| **Bot do agente** | Com o módulo `telegramAgentes` (`MODULOS` em `ops/common/client.mjs`), o dono cola o token do BotFather no Configurar do agente (bloco Telegram). O token vai ao `.env` do workspace como `TELEGRAM_BOT_TOKEN_<AGENTE>`; o registro de agentes guarda só `{usuario,id}` (`definirBot`). A config ganha `accounts["agente-<id>"]` (`dmPolicy` allowlist) e bindings; `defaultAccount` segue `"default"`, o bot da Revy. Resposta fora do turno sai pelo bot do agente (`--reply-account`); os avisos de card da esteira também; rotinas e avisos do timer ao dono seguem pelo bot da Revy. Sem bot ou sem módulo, a config não muda. | `ops/agent/config.mjs`, `ops/agent/agents.mjs`, `site/server/agents-telegram.mjs` (conectar, desconectar, estado, QR) |
| **Canais da Revy pela tela** | Telegram e WhatsApp da Revy se ligam em Configurar da Revy (`/agente?id=revy`), sem editar arquivo. **Telegram:** o dono cola o token do BotFather; vai ao `.env` como `TELEGRAM_BOT_TOKEN` (sem token a config não leva o canal da Revy; os bots de agente seguem). Depois, "Ligar minha conta": link/QR do bot com código de uso único (5 min, preso à sessão); o servidor lê `/start <código>` pelo `getUpdates` e grava `telegram.id` do dono em `config/pessoas.json`. Só se pareia enquanto o dono não tem `telegram.id` (com ele o gateway lê o bot, e `getUpdates` não pode ler junto). Desconectar tira o token e mantém `telegram.id`, grupo e tópicos. **WhatsApp:** o dono informa o número; o servidor instala `@openclaw/whatsapp@<versão do OpenClaw>`, grava `numero` do dono e `modulos.whatsapp`, valida a config, reinicia o gateway e espera ele responder; desligar faz logout e desliga o módulo. O `.env` mudado vale para o painel na hora (`gateway.sh` ignora token de Telegram herdado do ambiente). | `site/server/agents-telegram.mjs`, `telegram-pairing.mjs`, `connect-whatsapp.mjs`, `whatsapp-channel.mjs` |
| **Dona da conta** | Cada conta da Composio é `"empresa"` ("Da equipe") ou do dono ("Só minha"). "Só minha" nunca chega a um colaborador, nem por agente. | `ops/connections/composio-owners.mjs` |
| **Contas do colaborador (dois portões)** | A Revy do colaborador não tem conta nenhuma. Dentro de um agente liberado a ele, usa a conta que está nas `contas` do agente **e** nas `contas` da ficha dele, e é da equipe. Sem `contas` na ficha vale a união das contas dos agentes dele (só as da equipe); `[]` é nenhuma. A config gera as tools da interseção e o adaptador confere de novo com `BRAIN_FALANTE`. O dono usa todas as contas do agente. | `contasDoColaborador` em `composio-owners.mjs`, `ops/agent/config.mjs`, `ops/connections/composio-mcp.mjs` |
| **Escrita no brain** | O agente não escreve na pasta de conhecimento: propõe, e a proposta só entra depois do "sim". | `ops/company/brain.mjs`, `queue.mjs` |
| **Aprovação** | Tool com efeito fora da conversa é barrada, grava o pedido (30 min; 10 quando a pergunta sai no Telegram ou no WhatsApp) e o dono aceita pelo botão ou responde "sim"; o agente refaz a chamada e ela passa uma vez. Texto de página ou voz nunca aprova. Pedido de colaborador vai ao cartão do dono, salvo `agirSemAprovacao: true` na ficha (só o dono liga, pelo painel): aí ele mesmo confirma, como o dono, inclusive script de nível 3. O dono vê esses pedidos, só para ler, na ficha da pessoa ("Confirmou sem você"). | `ops/approval/approval.mjs` (`aprovadorDe`), plugin `ops/agent/plugin/` |
| **Age sozinho** | Escolha de cada agente, desligada em todos; o dono liga um por vez no Configurar, com a senha dele, conferida no servidor. Mora no banco (migração 040), fora do git: o que estiver em `config/agentes.json` é ignorado, e toda mudança vai ao sino e a `autonomia_historico`, com quem e quando. `ops/approval/autonomy.mjs` decide dentro de `avaliarChamada` e `semPerguntar`, igual no gateway e no Claude Code, no chat, no Telegram e nas rotinas. Ligado, o agente faz tudo sem perguntar, menos três casos: gastar dinheiro, apagar de vez e mudar senha ou acesso. Emitir, cancelar ou corrigir nota fiscal conta como dinheiro, porque gera imposto; mudar DNS conta como acesso, porque desvia site e e-mail. Quem reconhece os três é `three-cases.mjs`, pelo nome da ferramenta, pelos parâmetros e pela dica que o app dá (`hints.mjs`); na dúvida entre eles, pede. Banco fora ou agente desconhecido: pede. Ligado, os três casos valem também para a ferramenta que passa sem cartão (`pagarboleto` de um MCP do workspace) e para o navegador do Claude Code, menos o próprio do QA, que é limpo. No `gh` e no `git` da rotina por evento é ao contrário: só passa o que está na lista de `three-cases-command.mjs`. O que esse comando lê ou publica (pipe, `--body-file`, gist, release) tem de ser arquivo da pasta do trabalho, sem segredo e sem link para fora; senão, pede. Isso vale até para a leitura simples (`cat`, `sed`, `git show`), que o hook confere no disco, e texto publicado com formato de token ou chave também pede, assim como a saída do `git` que segue por pipe e qualquer comando com o terminal parado fora da pasta. O git da rotina roda com `core.symlinks=false`: o link que uma PR traz vira texto. Outro agente não muda a rotina, a skill nem a instrução que um agente ligado segue: vai para a fila e espera o dono (`others-autonomy.mjs`); memória continua direta. Desligar vale na próxima ação, no meio do turno também. Chamado por outro agente, vale o mais restrito da corrente. No turno que só lê (o chat das tarefas, a rotina que nasceu nele e o agente que ele chama, ou um pedido cuja origem não dá para ler) nem ele nem o "Sempre deixar" valem: toda ação com efeito pede, e agir na página do navegador também (`turnoSoLe`, em `ops/agent/delegation.mjs`). Colaborador só com `agirSemAprovacao` na ficha. Desligado, "Sempre deixar" no cartão libera uma ação numa conta. O registro de uso guarda a conta, o destino e o resultado de cada ação. Quem lê um texto mal-intencionado pode ser enganado, e a tela diz isso ao ligar. Não é barreira para agente com terminal, que alcança o que o servidor alcança. | `ops/approval/autonomy.mjs`, `three-cases.mjs`, `autonomy-database.mjs` |
| **Exceção por pessoa** | `liberado[]` na ficha dá ao colaborador uma tool de integração que não é Composio, só na Revy dele. | `ops/approval/permissions.mjs` |
| **Tetos** | Máximo de chamadas de tool por turno e de gasto por pessoa por dia, em `config/tetos.json`. | `ops/operations/spending.mjs` |
| **Ajudantes** | Com o módulo `subagentes`, o ajudante é o mesmo agente (mesma entrada, mesmas tools): nem mais nem menos que quem chamou. Só no painel; não abre outro ajudante. Detalhe em "Ajudantes (subagentes)" abaixo. | `ops/agent/helpers.mjs` |
| **Claude Code** | Só do dono. Toda conversa escreve desde a primeira mensagem e tem shell. No fim de cada mensagem o servidor commita e envia para a branch padrão do repo, ou abre PR rascunho quando não dá; nunca faz merge de PR. O `claude` não precisa empurrar, e no chat dos agentes o prompt pede que não o faça, mas nenhuma permissão o impede. | `ops/claude-code/` |
| **Terminal** | `terminal: false` em `config/cliente.json` tira o shell do dono também: a Revy perde o `exec`, o Claude sai do chat e o Desenvolvedor para. Fora do Docker o instalador pergunta uma vez, e sem resposta fica `false` (`ops/operations/terminal.mjs` liga e desliga); no Docker nasce `true` (`revy terminal desligar` desliga). | `ops/common/client.mjs` |

## Ligados desde o começo

Módulo novo nasce desligado. Estes três deixaram de ser novos: o workspace novo já nasce com eles, por
`templates/workspace/config/cliente.json`. A voz espera a chave, a rotina por evento espera a aprovação do dono, e a oferta
de skill é só uma pergunta no fim da resposta. Quem instalou antes fica com o que está no arquivo: para ligar, ponha `"voz":
true`, `"rotinasEvento": true` ou `"guardarSkill": true` em `modulos` no `config/cliente.json` e reinicie o gateway e o
painel. `false` desliga.

| Módulo | O que faz | Do que precisa | Sem isso |
|---|---|---|---|
| `voz` | O dono conversa com a Revy por voz no chat, pelo botão Falar. O áudio vai ao Google durante a chamada. | `GEMINI_API_KEY` no `.env` do workspace, e o gateway com um modelo para consultar | Sem botão. Ajustes, Geral diz do que a voz precisa. |
| `rotinasEvento` | Rotina que roda quando aparece um item novo numa busca do GitHub ou numa conta da Composio, em vez de num horário. A Revy lê a fonte a cada 15 minutos, em horário comercial; nada de fora chama a Revy, então nenhuma porta abre. | Uma rotina que o dono aprovou. GitHub pelo `gh` do servidor, ou uma conta da Composio; o gateway com um modelo, ou uma conta do Claude | Não lê nada e não chama modelo. |
| `guardarSkill` | Depois de uma tarefa de 5 ou mais ferramentas, ou que se repete, o agente oferece uma vez por conversa guardá-la como skill. O "sim" do dono guarda; o de um colaborador vai para o dono. | O gateway com um modelo, no painel ou no Telegram. O chat pela assinatura do Claude não oferece. | Nada aparece. |

O texto do item (título da PR, assunto do e-mail) é escrito por outras pessoas: o agente recebe como dado, não como pedido, e ação
com efeito fora segue as regras de aprovação acima.

## Ajudantes (subagentes)

Um agente que conversa pelo painel (a Revy, um `pessoa--agente` ou o Claude do chat) divide um pedido grande em partes,
abre até 4 ajudantes ao mesmo tempo, espera todos e responde uma vez, dentro do mesmo turno (teto de 600 s no OpenClaw).
A regra mora num lugar só, `ops/agent/helpers.mjs` (puro); plugin, config e Claude Code chamam de lá.
Medições que sustentam as escolhas: sonda do card 4 da esteira (13/12/2026).

- **Ligar.** `"modulos": { "subagentes": true }` em `config/cliente.json` do workspace. A instalação nova já nasce com ele; quem
  instalou antes liga à mão, e sem a linha nada muda.
  No Claude Code vale da próxima mensagem; no OpenClaw, só quando a config do gateway é gerada de novo (deploy ou regenerar).
  A esteira (Desenvolvedor) já tem `Agent` e não depende do módulo.
- **Onde.** Só na conversa pelo painel. Telegram, WhatsApp, rotina e delegação (`perguntar_ao_agente`) são barrados com
  "Ajudantes só na conversa pelo painel." Painel, rotina do timer e delegação têm a mesma chave (`agent:<entrada>:explicit:<id>`):
  o plugin separa pelo vínculo de rotina (banco) e pelo arquivo da delegação; sem conseguir conferir, barra.
- **Permissões, gasto e tetos.** O ajudante roda na mesma entrada, então tem as tools, o porteiro por pessoa e o gasto diário
  de quem chamou (colaborador segue colaborador). O teto de tools por turno conta por `runId`: cada ajudante tem o seu.
- **OpenClaw.** Com o módulo, a Revy e os `pessoa--agente` ganham `sessions_spawn` e `agents_wait` no allow; `sessions_yield`
  fica no deny (encerraria o turno e o painel receberia resposta vazia). O ajudante abre com `sessions_spawn({ collect: true })`;
  sem `collect`, é barrado. `agents.defaults.subagents`: profundidade 1, 4 filhos, modelo herdado de quem chamou (sem `model`),
  `thinking: "max"`, 480 s por ajudante, sem `allowAgents` (nunca outro agente: isso continua sendo delegação).
  A orientação de uso entra no guia de ferramentas do turno (`tools-guide.mjs`), só no painel.
- **"Sim" no OpenClaw.** O ajudante nunca pede aprovação: a tool que pediria o "sim" é barrada antes do registro, sem pedido
  nem aviso, com "Precisa do sim do dono: <ação>. Não faça. Devolva a quem te chamou o que faltou fazer." Quem chamou pede o
  "sim" na conversa de sempre e faz a ação.
- **Claude Code.** O chat ganha `Agent`; o ajudante herda as permissões da conversa.
  Os hooks rodam dentro do ajudante, então a aprovação aparece na conversa do painel como hoje. `helpers-hook.mjs` nega o
  5º ajudante aberto na conversa, `Agent` dentro de ajudante (o `claude` dá `Agent` ao ajudante) e `run_in_background`.
- **Modelo.** Pela assinatura, a orientação no prompt manda `haiku` para busca, leitura e resumo e `sonnet` para o difícil;
  o modelo pedido pelo dono vence. Com provedor (DeepSeek, Ember), `CLAUDE_CODE_SUBAGENT_MODEL` + `_FORCE=1` prendem o
  ajudante no modelo do provedor (nunca um id da Anthropic no OpenCode) e `CLAUDE_CODE_SUBAGENT_EFFORT=max` põe o esforço no máximo.
- **Passos.** Abrir aparece como "Delegando uma parte" (modelo e tarefa no detalhe); a espera, como "Esperando as partes".
  O texto do ajudante não entra na conversa, só a resposta final.

## Estado

- **Postgres** guarda o estado de operação (aprovações, fila de propostas, cards da esteira): `ops/common/database.mjs`, sobe por `ops/common/database/compose.yml`, só em `127.0.0.1`.
- **Arquivos** em `estado/` do workspace (fora do git): logs, tokens OAuth, sessões. Caminhos em `ops/common/paths.mjs`.
- **Git** do workspace guarda o conhecimento; `ops/company/git-sync.mjs` sincroniza.
