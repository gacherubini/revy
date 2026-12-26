# ops/agent

A ligação com o **gateway OpenClaw**: quem gera a config dele, quais agentes existem e como um passa trabalho a outro.

## Entradas

- `config.mjs`: gera a config do gateway a partir de `config/pessoas.json` (`node ops/agent/config.mjs [--raiz <dir>]` imprime o JSON).
  Cada pessoa vira um servidor MCP da pasta do brain, uma entrada de agente e, se tem Telegram, um binding.
  Sem segredo na saída: segredo entra por `${VARIAVEL}` do `.env`, trocada pelo OpenClaw.
- `gateway.sh`: sobe o gateway ou repassa um comando do `openclaw` no perfil do brain (`BRAIN_PERFIL`, `BRAIN_CONFIG`).
  `bash ops/agent/gateway.sh config validate` valida a config gerada. Pré-requisito: plugin `@openclaw/parallel-plugin`.
  Desliga o cache de compilação do OpenClaw, que cresce a cada subida e ninguém limpa, e apaga o que esta instalação deixou
  (`compile-cache.mjs`; `NODE_COMPILE_CACHE` no `.env` religa, na pasta escolhida). No Linux, limita as áreas de memória da
  glibc a 2 (`MALLOC_ARENA_MAX` muda). Na subida, dá ao V8 um espaço de objetos novos do tamanho da máquina
  (`gateway-memory.mjs`; `BRAIN_GATEWAY_SEMI_ESPACO_MB` muda). Não põe teto no heap: ao bater nele o gateway morre, com as
  conversas de todos.
- `agents.mjs`: registro `config/agentes.json`. A Revy sempre existe; entrada no gateway é `pessoa` (a Revy), `pessoa--agente`
  ou `pessoa--revy` (a Revy chamada por outro agente, `entradaDaRevyChamada`).
  O id nunca volta: `apagados` anota quem saiu, e criar pula também os ids com pasta em `privado/` ou conversa no banco.
- `delegation.mjs`: `perguntar_ao_agente`. Qualquer agente da pessoa (a Revy inclusive) pergunta a outro a que ela tem acesso
  (`agentesDaPessoa` + a Revy; nunca a si mesmo), em processo à parte; resposta acima de 45 s volta pelo canal da conversa
  de origem (pelo bot do agente, se a conversa era com ele).
  Sem canal de entrega (painel), perguntar de novo ao mesmo agente retoma o pedido pendente, sem turno nem vaga novos, mesmo
  com outro texto: a saída diz de qual pedido é (`<id>.lido`: sai uma vez só). Perguntar não pede "sim"; a ação com efeito do chamado pede, como sempre.
  - **Quem é chamado roda com perfil de agente.** A Revy chamada vai para `pessoa--revy` (`config.mjs`): a pasta dela só
    para ler (`write`/`edit`/`apply_patch` negados: é a pasta e o cwd do shell da Revy do dono, com `.git`, regras e skills;
    arquivo novo sai por `gerar_arquivo`), web, `brain_<p>__*` sem `rodar`/`prospeccao_*`/`propor_cron`, a Composio dela
    (escrita com "sim"); sem `exec`/`process`/Code Mode, `playwright__*`, MCP do workspace, timesheet nem as outras leituras
    pessoais. Sem binding.
  - **Estado fora do workspace**: tudo em `estado/delegacoes/<pessoa>/` — `agentes/<agente>/` (pedidos, `sessoes/`),
    `correntes/<id>/<n>` e `.trava`. Nenhuma entrada escreve lá. O lugar antigo (`privado/.../delegacoes`) é ignorado.
  - **Corrente**: cada `*.pedido.json` guarda `chave` (a origem: a conversa com a pessoa), `quem`, `pai`, `via` (o primeiro
    elo) e `corrente: { id, esperando, ancestrais }`, conferidos campo a campo ao herdar (`correnteDoPai`: id de 32 hex,
    agentes por `idValido`, ancestrais UUID, a forma que `delegar` grava); qualquer coisa torta recusa o pedido inteiro.
    Quem já espera na corrente não é chamado (A→B→A recusa). Teto de `TETO_DA_CORRENTE` (4) conversas por pedido da
    pessoa, somando a corrente inteira, em vagas criadas com `wx`. A corrente de uma sessão delegada sai do pedido que ela
    atende (tentando a sessão do contexto e o id da chave); sem pedido em andamento, não passa adiante. A Revy chamada só
    existe dentro de uma corrente, e id de sessão de delegação (UUID v5) sem o arquivo dela recusa. Ajudante (chave
    `:subagent:`) não pergunta.
  - **Limites, sob a `.trava` da pessoa** (criada com `wx`; conferir e gravar o pedido é uma coisa só, entre processos; trava
    velha é retomada por rename e conferência do ino/mtime, e cada um solta só a própria):
    3 em andamento sem contar quem espera outro agente; `TETO_DE_PROCESSOS` (6) delegações vivas contando todas.
  - Chave, sessão e turno vêm do gancho do plugin (`paramsComChave`, sempre por cima do modelo; sem o gancho a tool é barrada)
    ou, no Claude Code, do ambiente do MCP `equipe` (`ops/claude-code/team-mcp.mjs`). Sem chave válida da pessoa, recusa.
    O agente de Prospecção não pergunta em nenhum dos dois motores.
  - `sessoes/<sessao>.chave` e `.via`: a aprovação do chamado cai na conversa de origem (`ops/approval/approval.mjs`,
    `conversa` e `via`); o plugin espelha o cartão na conversa do painel de origem, e o "Não fiz" do pedido que venceu sai pelo bot
    daquela conversa (`avisoDoNaoFiz`).
  - Pergunta que veio do chat das tarefas (`esteira.chat`): o agente chamado não grava arquivo nem brain (`barradoPeloChat`).
    `turnoSoLe` é a regra dos dois motores para "Age sozinho" e "Sempre deixar" não valerem no chat, na rotina que nasceu nele e na corrente.
  - Segunda camada: na sessão delegada (`sessaoDelegada`: `pessoa--revy` sempre; nos outros, existir o arquivo da sessão),
    o plugin barra `exec`/`process`/`code_execution`/`wait`/`tool_search_code`, `rodar` e `prospeccao_*` (`barradoNaDelegacao`).
- `agents.mjs` também guarda o bot do agente (`definirBot`: só `{usuario,id}`; o token vai ao `.env` como `TELEGRAM_BOT_TOKEN_<AGENTE>`). Com o módulo `telegramAgentes`, `config.mjs` cria `accounts["agente-<id>"]` (allowlist) e bindings; `defaultAccount` segue `"default"` (a Revy). Sem bot, a config não muda.
- `channel-note.mjs`: no Telegram, pedido de código ao Desenvolvedor é apontado ao painel.
- `plugin/`: plugin `brain-tetos`, roda dentro do gateway (teto de tools por turno, gasto por pessoa por dia, guarda de aprovação).
  Quase só liga ganchos; a regra mora em `ops/operations/spending.mjs`, `ops/approval/` e `helpers.mjs`, e a das skills no Telegram em
  `ops/company/skill-in-conversation.mjs`. O que o plugin ainda decide: a marca da oferta de skill (grava no `reply_payload_sending`, vira `desde` em
  `tratarMensagem`), o filtro de propostas do `after_tool_call` (só as de menos de 2 min desta conversa), `skillsPendentes` e quais resumos já foram vistos.
  Também monta, no `before_prompt_build`, a regra de guardar como skill (`skill-offer.mjs`), só com o módulo `guardarSkill`.
- `skill-offer.mjs`: módulo `guardarSkill` (ligado na instalação nova; sem a linha no `config/cliente.json`, desligado). `regraDaOferta(pessoa, idioma)` é o texto da regra, `fraseDaOferta(idioma)` a pergunta,
  `OFERTA_RE` acha a oferta num texto, nas duas línguas, `conversaComPessoa` diz "painel" | "telegram" ou null (job, cron, heartbeat, delegação, rotina, WhatsApp).
  Reflexão, perfis `skills-*` e prompt com o PREAMBULO de crons ficam fora, no plugin. Puro, sem I/O.
- `helpers.mjs`: regra dos ajudantes (módulo `subagentes`, `docs/arquitetura.md`): `decidir` diz se a tool passa
  (abrir só no painel, ajudante não abre outro nem pede o "sim"), `configOpenClaw` dá `agents.defaults.subagents`,
  `orientacao` o texto do prompt, `ambienteDoAjudante` o modelo do ajudante no Claude Code com provedor. Puro, sem I/O.
- `model.mjs`, `provider.mjs`, `steps.mjs`, `context.mjs`: modelos e esforço, provedor, passos mostrados no painel, contexto do turno.
- `tools-guide.mjs`: o guia "Ferramentas à mão" (nomes completos das ferramentas comuns do perfil, no prompt de cada turno, depois do TOOLS.md). `context.mjs` também traz `avisoDeQueda` e `permissoesDoPerfil`.
- `openclaw-names.mjs`: o nome que o OpenClaw dá a servidor de MCP (corta em 30) e a tool (nome inteiro em 64). O allow/deny (`config.mjs`, `usarNomesDoOpenclaw`) e o guia usam este nome, não o declarado.
- `delegation-gate.md`: medição da entrega 7 (histórico).

## Invariantes

- O agente não edita a config do gateway: ela é regenerada a cada subida. Pessoa ou agente novo entra em `config/pessoas.json` ou `config/agentes.json`, não em `config.mjs`.
- O plugin roda no processo do OpenClaw e importa código do motor: ache o motor por `raizDoMotor()` (`ops/agent/plugin/roots.test.mjs` trava isso).
- Um "sim" falado não aprova nada: só canal de texto ou botão do cartão (`plugin/voice.test.mjs`).
- Mudou `config.mjs`: rode `config.test.mjs`; ele checa a forma exata da config por cenário.
- Ajudante é sempre o mesmo agente (sem `allowAgents`): é isso que garante as permissões de quem chamou. Trabalho de outro
  agente continua pela delegação. `sessions_yield` fica no deny: encerra o turno e o painel lê só a resposta dele.

## Testar

`node --test ops/agent/config.test.mjs` (e o arquivo da área). Os testes do plugin sobem um subprocesso com uma `api` de mentira.
