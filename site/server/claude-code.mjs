// Claude Code in Chat: what the dashboard calls in /api/claude-code/*. Joins the login (ops/claude-code/login.mjs), the cited repo,
// the conversation worktree (cycle.mjs), the permissions (permissions.mjs) and the execution of the official `claude` (execution.mjs).
// The steps go to the same file the agent uses (ops/agent/steps.mjs), so the dashboard shows them live without a new screen.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { rm } from 'node:fs/promises';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { registrarPasso } from '../../ops/agent/steps.mjs';
import { criarTurnoDoClaude, custoDoGasto, refDoPreco } from '../../ops/observability/claude-turns.mjs';
import { mascarar, segredosPadrao } from '../../ops/common/mask.mjs';
import { lerCliente, moduloLigado } from '../../ops/common/client.mjs';
import { estadoDoClaude, executarSimples, BINARIO, DICA_LOGIN_APP } from '../../ops/claude-code/login.mjs';
import { lerContas, pastaDaConta, prepararPasta, prepararPastaDoOpencode } from '../../ops/claude-code/accounts.mjs';
import { COMANDO_MAX_MS, atenderVez, pastaDaVez } from '../../ops/claude-code/heavy-folder.mjs';
import { PASTA_SUPERPOWERS } from '../../ops/claude-code/superpowers.mjs';
import { gravarLimites, lerLimites } from '../../ops/claude-code/limits.mjs';
import { acharRepo, atualizarSoLeitura, ehBaseDeRotina, garantirClone, listarLocais, pastaDeRepos, pastaDoRepo } from '../../ops/claude-code/repos.mjs';
import { listaSoLeitura, nomeDaPasta, remotoSoLeitura, slugSoLeitura } from '../../ops/claude-code/read-only.mjs';
import { acharPR, conferirPR } from '../../ops/claude-code/existing-pr.mjs';
import { comoLigarOTerminal } from '../../ops/operations/terminal.mjs';
import { remotoDe } from '../../ops/claude-code/lock.mjs';
import { nodeDaHome, temSandbox } from '../../ops/claude-code/sandbox.mjs';
import { ehCloneDoBrain, recorteDe, tirarLinksParaFora } from '../../ops/claude-code/project-subset.mjs';
import { REGRA_DO_CHAT, REGRA_DO_CHAT_COM_TERMINAL, chatLigado, rotinaDeAntesDoChat, terminalDoChat } from '../../ops/pipeline/tasks-tools.mjs';
import { configuracaoDaConferencia, configuracaoDaRotina, configuracaoDaSessao, configuracaoDoAgenteProspeccao, configuracaoDoChatDeTarefas, configuracaoDoPlano, configuracaoDoRestrito, configuracaoRestrita, semReescreverOAgente, soLeituraEm } from '../../ops/claude-code/permissions.mjs';
import { contaSemOModelo, fraseDaFalhaDefinitiva, nomeDoModelo } from './model-failure.mjs';
import { skillsForaDoAgente } from '../../ops/skills/who-uses.mjs';
import { PEDIDO_DE_RESUMO, conferirResumo, notaDaSkill, notaDoProjeto, notaDoResumo, pastasDoContexto, projetoDaConversa, resumoDaResposta } from './conversation-context.mjs';
import { NAVEGADORES, SOB_DEMANDA, configMcp, configMcpDoQa, disponiveis as disponiveisPadrao, navegadoresDoLugar } from '../../ops/claude-code/browsers.mjs';
import { configMcpProspeccao } from '../../ops/claude-code/prospecting-mcp.mjs';
import { configMcpMemoria } from '../../ops/claude-code/memory-mcp.mjs';
import { configMcpRotina } from '../../ops/claude-code/routine-mcp.mjs';
import { configMcpEquipe } from '../../ops/claude-code/team-mcp.mjs';
import { configMcpPesquisa } from '../../ops/claude-code/research-mcp.mjs';
import { idiomaDaPessoa, regraDeIdioma } from '../../ops/agent/language.mjs';
import { fraseEm, motivoEm } from '../../ops/common/text.mjs';
import { notaDoNome } from '../../ops/agent/agent-name.mjs';
import { contextoParaClaudeCode, quemAprende } from '../../ops/company/preferences.mjs';
import { mcpDaEntrada } from '../../ops/claude-code/connections-mcp.mjs';
import { idDaEntrada, lerAgentes, REVY, tipoDoAgente } from '../../ops/agent/agents.mjs';
import { NO_CHAT } from '../../ops/open-source/config.mjs';
import { isOpenSourceId, refuseChat } from '../../ops/open-source/guard.mjs';
import { abrirExecucao, fecharExecucao } from '../../ops/prospecting/runs.mjs';
import { configMcp as configMcpDoAgenteDeProspeccao } from '../../ops/prospecting/mcp.mjs';
import { promptDoAgente } from '../../ops/prospecting/prompt.mjs';
import { semAprovacaoNaFala } from '../../ops/prospecting/speech.mjs';
import { notaDasDecisoes } from '../../ops/prospecting/pending.mjs';
import { agentesDaPessoa, lerPessoas, pastaDaEntrada, pastaDoAgente } from '../../ops/people/person.mjs';
import { ehDono } from '../../ops/company/brain.mjs';
import { criarCiclo } from '../../ops/claude-code/cycle.mjs';
import { resumoDoTurno, separarResumo } from '../../ops/claude-code/commit.mjs';
import { partesDoTurno, semRespostaAoParar } from '../public/turn-parts.mjs';
import { criarMeioDoTurno, CONTINUE_O_TRABALHO, CUTUCADA, MAX_CONTINUACOES, OUVIU_NO_MEIO, paraContinuar, RESPONDA_O_MEIO, soNadaAFazer } from './midturn.mjs';
import { ondeEstaASessao, rodar as rodarPadrao, SEM_CHAVE, TOOLS_ALONE, TOOLS_CONFERENCIA, TOOLS_DO_PLANO, TOOLS_LEITURA, TOOLS_ROTINA, toolsDoChat } from '../../ops/claude-code/execution.mjs';
import { ambienteDoFilho, somarConfigGit } from '../../ops/claude-code/environment.mjs';
import { TEMPO_MAX_CLAUDE_MS } from '../../ops/routines/constants.mjs';
import { TOKEN_GH } from '../../ops/routines/github.mjs';
import { raizDoMotor } from '../../ops/common/roots.mjs';
import { fraseDoLimite, criarFluxo } from '../../ops/claude-code/stream.mjs';
import { criarVagas } from '../../ops/claude-code/slots.mjs';
import { criarFalhas } from './failures.mjs';
import { criarUsoRecente } from './usage-reading.mjs';
import { executar } from '../../ops/claude-code/proc.mjs';
import { CLAUDE_CODE, CLAUDE_CODE_DEEPSEEK, PROVEDORES_CLAUDE_CODE, SEM_CHAVE_DO_DEEPSEEK, ehClaudeCode, ehClaudeCodeOpencode, versaoDoClaude } from '../../ops/agent/model.mjs';
import { erro, validarTexto } from './skills.mjs';
import { preferenciasDe } from './profile.mjs';
import { MAX_ANEXOS, NOME_GERADO, levarFotosAoAgente } from './attachments.mjs';
import { localizarArquivo } from './files.mjs';
import { exigirSemResumo } from '../../ops/company/lost-project.mjs';
import { TICKETS_JUNTOS_MAX, aliasAntigo, ehOBrain, repoValido } from '../../ops/pipeline/config.mjs';
import { DA_REVISAO, semRelatorio } from '../../ops/pipeline/stages.mjs';
import { pastaDeTrabalho } from '../../ops/pipeline/folder.mjs';
import { PASTA_DOS_ANEXOS } from '../../ops/pipeline/plan.mjs';
import { pastaEsteira } from '../../ops/common/paths.mjs';
import { LIMITE as LIMITE_DE_AJUDANTES, orientacao } from '../../ops/agent/helpers.mjs';
import { esquecerAjudantes, pastaDosAjudantes } from '../../ops/claude-code/helpers-folder.mjs';
import { criarTemporaria } from '../../ops/common/temporary.mjs';
import { semFormatoDoPainel } from '../public/dashboard-format.mjs';
import { AVISO_RETOMOU, lerNotaDoHistorico } from './conversation-history.mjs';
import { busyChat } from './busy-chat.mjs';
import { criarVisto, ehTrabalho, trocaDe } from './seen-per-engine.mjs';

// `alvo` stays below `base` (it is not the base itself nor leaves it through ..).
const dentroDe = (base, alvo) => { const r = relative(resolve(base), resolve(alvo)); return r !== '' && r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r); };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMITE_TEXTO = 4000;
const CACHE_LOGIN_MS = 30_000;
const HOOK = fileURLToPath(new URL('../../ops/claude-code/lock-hook.mjs', import.meta.url));
// Prospecting agent chat: without Bash (execution.mjs TOOLS_ROTINA is the same list shape). The web comes in with the secrets deny.
// `webNativa: false`: with another model behind, Claude Code's WebSearch returns "ok" without any link; only the MCP `pesquisa` one stays.
const toolsDaProspeccao = ({ webNativa }) => `Read,Edit,Write,Glob,Grep,Skill,ToolSearch${webNativa ? ',WebFetch,WebSearch' : ''}`;
const SEM_VAGA_DO_CLAUDE = 'O servidor está ocupado com outros processos do Claude. Tente em instantes.';
const HOOK_APROVACAO = fileURLToPath(new URL('../../ops/claude-code/approval-hook.mjs', import.meta.url));
// Goes into the system of the stages before the approved plan. The repo instructions do not come in by themselves: its settings are not read.
const SEM_PLANO_AINDA = (pasta) => `O dono ainda não aprovou o plano deste card. Nesta etapa não há terminal, rede nem conexões: leia o repo com Read, Glob e Grep (comece pelo CLAUDE.md e pelo AGENTS.md dele, se houver) e grave só dentro de ${pasta}. Se uma skill pedir comando, siga sem ele. O que só um comando responderia vai para o plano, como coisa que o Dev confere.`;
const HOOK_SO_NA_PASTA = fileURLToPath(new URL('../../ops/claude-code/folder-only-hook.mjs', import.meta.url));
const HOOK_AJUDANTES = fileURLToPath(new URL('../../ops/claude-code/helpers-hook.mjs', import.meta.url));
// The card stages that test or use the browser: they join the queue of the heavy turn. No other session does (rodarEtapaDoCard).
const HOOK_DA_VEZ = fileURLToPath(new URL('../../ops/claude-code/heavy-hook.mjs', import.meta.url));
const COM_VEZ = ['dev', 'qa'];
// Helper cap of the card stage (the pipeline always has `Agent`): the chat one, or more if the Dev can do more tickets in one
// round. The batch asks for one subagent per ticket, all at the same time, and `freios.ticketsJuntos` goes up to TICKETS_JUNTOS_MAX.
export const LIMITE_DE_AJUDANTES_DO_CARD = Math.max(LIMITE_DE_AJUDANTES, TICKETS_JUNTOS_MAX);
// The routine Bash hook (2.3): whoever builds the settings (configuracaoDaRotina) uses this path, and rodarRotina checks.
export const HOOK_ROTINA = fileURLToPath(new URL('../../ops/claude-code/routine-hook.mjs', import.meta.url));
const OCUPADA = 'Esta conversa ainda está respondendo. Aguarde ou abra outra.';
// Card conversation: only the pipeline speaks in it. A common message would run `fechar` with the writing the stage released and
// would push to the default branch without PR or confirmation.
export const DO_CARD = 'Essa conversa é de um card da esteira; fale pelo card.';
// Expired login, in the dashboard selector's sentence (site/public/claude-code.mjs): the reader is on the dashboard, not the terminal.
const SEM_LOGIN = 'O Claude ainda não está ligado. Entre na sua conta em Configuração, passo Claude.';
const LOGIN_EXPIROU = 'O login do Claude expirou. Entre de novo em Ajustes, Modelos.';
const CHAVE_RECUSADA = 'O OpenCode recusou a chave (OPENCODE_API_KEY). Confira a assinatura do OpenCode Go e a chave no .env da VPS.';
// Error with a product sentence (falhaDoClaude, missing key, login): `paraODono` says the sentence may go to the notice even
// being 5xx; its 503 (`fixo`) does not pass by itself (no key, no login, expired login, refused key). The chat resume
// (resume-chat.mjs) does not repeat these and shows the reason; the 503s without `fixo` (busy conversation, no slot) remain passing.
export const doProduto = (status, frase) => Object.assign(erro(status, frase), { paraODono: true, ...(status === 503 && { fixo: true }) });
// `livre`: Revy conversation (read-only repo included) or the Developer tasks chat with `esteira.terminal`, without sandbox, with free shell on the VPS (permissions.mjs, environment.mjs).
// `brain`: the conversation is about the brain itself (no repo cited). The note goes in the first message and again when the mode changes
// (an old conversation that ran read only gets the note once).
const DEPOIS_DO_COMMIT = (brain, soPR) => brain
  ? " No brain, o painel roda lint, skills:teste e npm test e só junta na main se passarem; depois de juntar, o deploy automático sobe em até 1 min. Não diga que está pronto ou no ar: se algo não entrar, o painel avisa na resposta."
  : soPR
    ? " O servidor abre um PR rascunho com o que mudou aqui; nada vai direto para a main. Não rode git push nem gh pr para isso. Saída de comando que precisar guardar vai numa pasta temporária, não na worktree. Não diga que está pronto ou no ar: o painel acrescenta à resposta o que aconteceu."
    : " O servidor envia para a main do repo (ou abre um PR rascunho se não der). Não diga que está pronto ou no ar: o painel acrescenta à resposta o que aconteceu.";
// --resume of a session Claude Code cannot find (history deleted, account folder without the `projects` link): the message
// runs again as a new conversation, with the first message note, and the owner is told.
const SEM_CONVERSA = /No conversation found with session ID/i;
// The pipeline's test for the same failure (ops/pipeline/pipeline.mjs), wider: the stage does not swap the sentence of an error the
// pipeline will treat as a vanished session (the session id may have "401" or "403", which the refused key reading would catch).
const SEM_CONVERSA_NA_ESTEIRA = /No conversation found/i;
const NOTA_RECOMECO = '[Painel: a sessão anterior desta conversa não abriu no Claude Code; esta é uma conversa nova, sem o histórico dela. Se precisar de algo de antes, pergunte.]';
// "Run now" (or Esc) without new text: the step in progress is cut and the new turn needs a `user` to start. The owner's
// messages still waiting go in together, before this one.
export const PAROU_PARA_OUVIR = '[Painel: o dono cortou o passo em curso para você ler já as mensagens dele acima. Responda a elas antes de usar qualquer ferramenta; depois siga o trabalho, se o pedido dele não mudar isso.]';
// It read the midway message and stayed silent: the short thought becomes the reply, otherwise the reminder goes (CUTUCADA) and, at the end, the short
// turn (RESPONDA_O_MEIO). The rule is the same for chat and the card stage: midturn.mjs.
// The note that goes with each midway message (OUVIU_NO_MEIO) also lives there: the gateway (agent.mjs) sends the same.
export { CUTUCADA, OUVIU_NO_MEIO, RESPONDA_O_MEIO };
const NOTA_PARADO ='[Painel: o turno anterior foi parado pelo dono no meio. O que estava mexido está no commit "Save work in progress" da branch da conversa. Este aviso é só contexto: faça o que a mensagem abaixo pede. Só volte ao que parou se ela pedir.]';
// Absolute path: the conversation worktree is not the owner's privado/ folder, and Claude Code's Read opens image and PDF.
// The superpowers skills tell to create a worktree, merge and open a PR (using-git-worktrees and
// finishing-a-development-branch, which were left out of the copy): here the dashboard does that.
const NOTA_SUPERPOWERS = " As skills do superpowers valem, menos os passos de criar worktree, juntar branch ou abrir PR: isso é do painel.";
export const notaDeAnexosDoClaude = (caminhos) => `[Painel: o dono anexou ${caminhos.length === 1 ? 'um arquivo' : `${caminhos.length} arquivos`} a esta mensagem. Abra com Read antes de responder:\n${caminhos.map((c) => `- ${c}`).join('\n')}]`;
const LUGAR_DO_SHELL = (container) => container
  ? `shell livre dentro do container da Revy como o usuário ${userInfo().username}, sem sandbox: logs em .git/brain-servico-*.log do workspace, .env, qualquer pasta pelo Bash (Read/Edit/Write só na worktree, na sua pasta e na home). Não há systemd: reinicie um serviço com node ${join(raizDoMotor(), 'ops/operations/service.mjs')} reiniciar <nome>. O que se instala fora da home some quando o container é recriado.`
  : `shell livre na VPS como o usuário ${userInfo().username}, sem sandbox: systemctl --user, logs, .env, qualquer pasta pelo Bash (Read/Edit/Write só na worktree, na sua pasta e na home).`;
const NOTA = (cwd, branch, livre, brain, container, superpowers = true, soPR = false) => livre
    ? `[Painel: conversa do Claude Code. Você trabalha numa worktree própria${branch ? ` (branch ${branch})` : ""} e tem ${LUGAR_DO_SHELL(container)} O servidor commita ao fim da mensagem; se mudou arquivo, a última linha da resposta é Commit: <resumo em inglês, imperativo, até 72 caracteres>.${DEPOIS_DO_COMMIT(brain, soPR)}${superpowers ? NOTA_SUPERPOWERS : ""}]`
    : `[Painel: conversa do Claude Code. Você trabalha numa worktree própria${branch ? ` (branch ${branch})` : ""}. Não commite: o servidor commita ao fim da mensagem. Se mudou arquivo, a última linha da resposta é Commit: <resumo em inglês, imperativo, até 72 caracteres> (vira a mensagem do commit e o dono não a vê). Não rode git push nem gh pr: o servidor commita e ${soPR ? "abre um PR rascunho com o que mudou num repo; nada vai direto para a main dele" : "envia para a main do repo (ou abre um PR rascunho se não der)"}. O que não estiver nas permissões é negado: diga o que precisaria.${NOTA_SUPERPOWERS}]`;

// The tasks chat session that had the terminal in the last turn and does not have it in this one.
const NOTA_PERDEU_O_TERMINAL = '[Painel: nesta mensagem você está sem terminal: só lê. O que esta conversa disse antes sobre ter shell não vale agora.]';

// Without shell (mostly the desktop app without Full access): writes only in the worktree and its folder, without Bash; the server commits as in common mode.
const NOTA_SEM_SHELL = (branch, { onde, comando }) => `[Painel: conversa do Claude Code SEM TERMINAL. Você trabalha numa worktree própria${branch ? ` (branch ${branch})` : ""} e só tem Read, Edit, Write, Glob e Grep nela e na sua pasta, mais as conexões; não há Bash nem comandos. Se a tarefa precisar rodar algo neste computador, diga que ${onde === "app" ? "isso pede o Acesso completo (menu da Revy perto do relógio)" : `o terminal está desligado nesta instalação e que o dono liga, no computador dela, com: ${comando}`}. O servidor commita ao fim da mensagem; se mudou arquivo, a última linha da resposta é Commit: <resumo em inglês, imperativo, até 72 caracteres>.${NOTA_SUPERPOWERS}]`;

// An agent that does not see all projects: its worktree only has what it sees, and the terminal runs in the box (or does not exist). The note does not
// say what was left out.
const SEM_O_BRAIN = 'Este agente não vê todos os projetos, então não abre o repositório do brain.';
const NOTA_DO_RESTRITO = (branch, { caixa, brain }) => `[Painel: conversa do Claude Code. Você trabalha numa worktree própria${branch ? ` (branch ${branch})` : ""}${brain ? " com a parte do brain que é sua" : ""}. ${caixa
  ? "O Bash roda numa caixa: lê e grava só na worktree, na sua pasta e em $TMPDIR (o que gravar em outro lugar some quando o comando acaba), e a internet passa por um proxy; os serviços deste computador (localhost) não respondem ali."
  : "Aqui não há Bash nem comandos: use Read, Edit, Write, Glob e Grep na worktree e na sua pasta, mais as conexões."} ${brain
  ? "O git daqui é um repositório vazio, sem o histórico do brain: quem commita é o servidor, ao fim da mensagem, e só o que estiver em Projects/<projeto>/, Resources/ e Spaces/. Memória, skill, rotina e o resto do brain vão pelas tools do brain."
  : "Não commite nem rode git push: o servidor commita ao fim da mensagem e envia para a main do repo (ou abre um PR rascunho se não der)."} Se mudou arquivo, a última linha da resposta é Commit: <resumo em inglês, imperativo, até 72 caracteres>.${NOTA_SUPERPOWERS}]`;

// The input folder is the same in OpenClaw (its workspace), in Claude Code and in routines: without this the agent saved in the
// worktree, the commit took it to the brain root and the other engine did not find it. Goes into the system of every turn, for any agent.
export const notaDaPasta = (pasta) => `## Sua pasta

${pasta}

É a mesma em qualquer modelo e nas suas rotinas. O que você guarda para as próximas vezes (diário, perfil, listas, medidas, anotações) fica nela, sempre pelo caminho absoluto; caminho relativo a "sua pasta" nas suas instruções quer dizer esta. Antes de dizer que não tem um registro, procure nela. Nunca guarde isso na worktree da conversa: a worktree é só para mudar arquivos do repositório que o dono pediu. O que muda nesta pasta não entra no commit da conversa, então não gera a linha Commit.`;

// The AGENTE.md the sync writes in privado/<owner>/agentes/<id>/; if it does not exist yet, the same text from the registry.
function instrucoesDoAgente(raiz, pessoa, id) {
  try { return readFileSync(join(pastaDoAgente(raiz, pessoa, id), 'AGENTE.md'), 'utf8'); } catch { /* not yet synced */ }
  const a = lerAgentes(raiz)[id];
  return a ? `# ${a.nome}

${a.faz}

## Instruções

${a.instrucoes}
` : null;
}

// ---------- event routine: what rodarRotina checks before running ----------
// The routine claude runs with nobody watching, reading third-party text, with GH_TOKEN in the environment. The settings do not come from
// outside: rodarRotina builds its own with configuracaoDaRotina (no hook command from the caller to check). From the caller
// come only the `hookArgs` below; root, cwd and hook head are the run's, already checked.
const HOOK_ARGS_DA_ROTINA = ['entrada', 'sessao', 'cron', 'repo', 'pr'];
const CAMPOS_DA_ROTINA = ['conta', 'cwd', 'texto', 'sistema', 'hookArgs', 'extraDirs', 'ghToken', 'sinal', 'quem'];
function conferirHookArgs(h) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) throw new Error('rodarRotina: hookArgs precisa ser um objeto');
  const fora = Object.keys(h).find((k) => !HOOK_ARGS_DA_ROTINA.includes(k));
  if (fora) throw new Error(`rodarRotina: hookArgs não aceita ${fora}`);
  if (['entrada', 'sessao', 'cron'].some((k) => typeof h[k] !== 'string') || ['repo', 'pr'].some((k) => h[k] != null && typeof h[k] !== 'string')) throw new Error('rodarRotina: hookArgs com valor que não é texto');
}
// Routine folders by allow list (Read/Glob/Grep count in them whole): the cwd is a direct child of
// <repos>/.worktrees/rotinas (the base of prepararBase) and the head (extraDirs, at most one: the hook knows only one) is
// exactly <raiz>/estado/rotinas/<uuid>/cabeca. They return the resolved path: that is what goes to rodar and to the hook.
// Both need to exist and the real path has to be the expected one from the anchor's real one: a link (symlink or junction)
// anywhere below the anchor refuses. Second check: it is not and does not contain the engine, workspace or home.
const realDe = (p) => { try { return realpathSync.native(p); } catch { return null; } };
const formasDe = (p) => { const r = resolve(p); const real = realDe(r); return real && real !== r ? [r, real] : [r]; };
const cobre = (pasta, alvo) => { const r = relative(pasta, alvo); return r === '' || (r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r)); };
const ehCaminho = (p) => typeof p === 'string' && p !== '' && !/\p{Cc}/u.test(p) && isAbsolute(p);
function conferirPastaDaRotina(p, nome, proibidas) {
  if (formasDe(p).some((a) => proibidas.some((b) => cobre(a, b)))) throw new Error(`rodarRotina: ${nome} não pode ser nem conter o motor, o workspace ou a home (${p})`);
}
function conferirBaseDaRotina(cwd, reposDir, proibidas) {
  if (!ehCaminho(cwd) || !ehBaseDeRotina(reposDir, cwd)) throw new Error('rodarRotina: cwd precisa ser uma base em .worktrees/rotinas');
  const ancora = realDe(resolve(reposDir));
  if (!ancora || realDe(resolve(cwd)) !== join(ancora, '.worktrees', 'rotinas', basename(resolve(cwd)))) throw new Error('rodarRotina: cwd não existe ou passa por um link');
  conferirPastaDaRotina(cwd, 'cwd', proibidas);
  return resolve(cwd);
}
function conferirCabecaDaRotina(d, raiz, proibidas) {
  const r = ehCaminho(d) ? resolve(d) : null;
  const id = r ? basename(dirname(r)) : '';
  if (!r || basename(r) !== 'cabeca' || !UUID.test(id) || dirname(dirname(r)) !== resolve(raiz, 'estado', 'rotinas')) throw new Error('rodarRotina: extraDirs só aceita <raiz>/estado/rotinas/<id>/cabeca');
  const ancora = realDe(resolve(raiz));
  if (!ancora || realDe(r) !== join(ancora, 'estado', 'rotinas', id, 'cabeca')) throw new Error('rodarRotina: extraDirs não existe ou passa por um link');
  conferirPastaDaRotina(r, 'extraDirs', proibidas);
  return r;
}
// Only what is safe to take from a rodar error: the message goes through the mask and the stack is born here (the old one carries the raw message).
const CAMPOS_DO_ERRO = ['cancelado', 'limite', 'janelas', 'gasto'];

// `historico(person, conversation, { limite })`: the last messages of the conversation in the dashboard database (conversas.historico), for the
// session that restarts without the previous one (conversation-history.mjs). Without it, the restart goes on without history, as before.
// `vez`: the queue of the heavy turn, one per installation (criarVezPesada, ops/pipeline/heavy-turn.mjs). Without it, no stage waits.
export function criarClaudeCode({ raiz, env = process.env, estadoPassos, agora = () => Date.now(), login = estadoDoClaude, rodar: rodarDeFora = rodarPadrao, ciclo, clonar = garantirClone, atualizar = atualizarSoLeitura, conferir = conferirPR, reposDir = pastaDeRepos(env), sandbox: temCaixa = temSandbox, binario, binArgs = [], home = homedir(), disponiveis = disponiveisPadrao, segredos = segredosPadrao, contas = lerContas, limites = { gravar: gravarLimites, ler: lerLimites }, executarLimites = executarSimples, vagas = criarVagas({ maximo: Infinity }), prospeccao: prospeccaoDoPainel = null, historico = null, openSource = () => null, vez = null }) {
  const bin = binario ?? BINARIO(env);
  // Every `claude` from here (chat, summary, card stage, routine) counts as account use; the limits reading does not (usage-reading.mjs).
  const usoRecente = criarUsoRecente({ agora }), rodar = (pedido) => usoRecente.durante(() => rodarDeFora(pedido));
  ciclo ??= criarCiclo({ raiz, reposDir, agora, env });
  const visto = criarVisto({ raiz });
  const ocupados = new Map();
  // Each turn releases only the lock it took itself (the entry is the token): one's finally does not erase another's.
  const soltarTrava = (trava, dono) => { if (ocupados.get(trava) === dono) ocupados.delete(trava); };
  // Pipeline stages running now (only for progress and emUso). A card may have two: Review and Security.
  const etapas = new Set();
  const naEtapa = (id) => [...etapas].some((t) => t.conversa === id);
  // repo -> the preparation in progress (clone, fetch, worktree): two cards of the same repo, or a card's two processes, never do it at
  // the same time (git locks the clone refs, and the cycle reads and writes the conversation state).
  const preparando = new Map();
  function umPreparoPorVez(repo, preparar) {
    const p = (preparando.get(repo) ?? Promise.resolve()).catch(() => {}).then(preparar);
    preparando.set(repo, p);
    p.catch(() => {}).finally(() => { if (preparando.get(repo) === p) preparando.delete(repo); });
    return p;
  }
  // Event routines running now (only for the account's emUso: they are not conversations and do not enter progress).
  const rotinas = new Set();
  const falhas = criarFalhas({ agora });
  const caches = new Map(), renovando = new Map();
  // The account folder only counts with the module on and outside the personal one; off, everything runs as before.
  const ligado = () => moduloLigado('contasClaude', raiz);
  const ambienteDaConta = (conta) => (ligado() && conta !== 'pessoal' ? { CLAUDE_CONFIG_DIR: pastaDaConta(conta, home) } : null);
  // Before running on an account: the folder and the `projects` link to the personal history. The folder may be missing even with the
  // account in the registry (new VPS, restored backup, login by SSH); without the link --resume would not find the conversation.
  const prepararConta = (conta) => { if (ligado() && conta !== 'pessoal') prepararPasta(conta, home); };
  // The `claude` config folder of a turn (where the transcripts stay): the account's, the dashboard environment's or ~/.claude.
  const pastaDeConfig = (envConta) => envConta?.CLAUDE_CONFIG_DIR || env.CLAUDE_CONFIG_DIR || join(home, '.claude');
  // The login tip for an account that is not the personal one: running /login on the VPS would relogin ~/.claude, the wrong account.
  const comDica = (conta, valor) => (ligado() && conta !== 'pessoal' && valor?.estado === 'expirou'
    ? { ...valor, dica: `Entre de novo na conta ${conta} em Ajustes › Modelos.` } : valor);

  // `rapido`: one that only paints the dot (opening Chat) receives the last value at once, even old, and the renewal runs in the background.
  async function estado({ forcar = false, rapido = false, conta = 'pessoal' } = {}) {
    const cache = caches.get(conta) ?? { quando: -Infinity, valor: null };
    const fresco = agora() - cache.quando < CACHE_LOGIN_MS;
    if (!forcar && cache.valor && (fresco || rapido)) {
      if (!fresco && !renovando.has(conta)) {
        const envConta = ambienteDaConta(conta);
        renovando.set(conta, login({ bin, ...(envConta && { env: envConta }) }).then((v) => { caches.set(conta, { quando: agora(), valor: comDica(conta, v) }); }, () => {}).finally(() => { renovando.delete(conta); }));
      }
      return cache.valor;
    }
    const envConta = ambienteDaConta(conta);
    const valor = comDica(conta, await login({ bin, ...(envConta && { env: envConta }) }));
    caches.set(conta, { quando: agora(), valor });
    return valor;
  }
  // State of all accounts, for the selector: each one's login and the last stored use (or null).
  async function listarContas() {
    const guardados = limites.ler(raiz);
    return Promise.all(contas(raiz).contas.map(async ({ nome }) => ({ nome, ...(await estado({ rapido: true, conta: nome })), limites: guardados[nome] ?? null })));
  }
  // Claude Code (DeepSeek): the OpenCode key, and the provider `rodar` uses in place of the account.
  const chaveDoOpencode = () => env[PROVEDORES_CLAUDE_CODE[CLAUDE_CODE_DEEPSEEK.ref].chave]?.trim() || null;
  const provedorDoOpencode = (chave, ref) => ({ ...PROVEDORES_CLAUDE_CODE[ref], chave });
  // The estimated cost of each turn on the OpenCode key (on the subscription there is none: it does not charge per reply) goes to whoever the dashboard
  // put in `contarGasto`, for Consumption. Chat, resume, routine and Telegram all pass through here.
  let aoGastar = null;
  const contarGasto = (fn) => { aoGastar = fn; };
  // Sums a turn's processes (`contar`) and writes one row at the end (`gravar`). Without a price in the table, writes nothing.
  function gastoDoTurno({ pessoa, conversa, modelo, turno = null }) {
    let custo = 0;
    return {
      contar(r) { custo += custoDoGasto(modelo, r?.gasto) ?? 0; turno?.gastou(r); return r; },
      async gravar() { if (custo > 0 && aoGastar) { try { await aoGastar({ pessoa, conversa, modelo: refDoPreco(modelo), custo }); } catch { /* without database: the turn already went */ } } },
    };
  }
  // One row per reply in the `turnos` table, for the Monitor screen (ops/observability/claude-turns.mjs): `fn` runs the turn and
  // keeps telling it what happened; the row is written when `fn` returns, without anyone waiting for it.
  async function comTurno(base, fn) {
    const turno = criarTurnoDoClaude({ raiz, agora, base: { ...base, agente: base.agente || REVY } });
    try { const r = await fn(turno); turno.acabou(r); return r; }
    catch (e) { turno.falhou(e); throw e; }
    finally { turno.gravar(); }
  }
  // Account and provider of a turn (chat, summary and card stage). Does not throw or touch disk: without the OpenCode key returns
  // `{ semChave: true }` and the caller decides the error (chat's 503, stage's Error). DeepSeek and Ember run without account
  // (`conta: null`), without login or subscription limit. `preparar()` creates the account folder (or the OpenCode one) and returns the
  // environment and provider of `rodar`: the chat only calls it after checking login and account again.
  // `versao`: the subscription Claude one the ref asks for (goes to `--model`), or null (`rodar` uses the factory one).
  function motorDoTurno({ modelo, conta }) {
    const deepseek = ehClaudeCodeOpencode(modelo);
    const chave = deepseek ? chaveDoOpencode() : null;
    if (deepseek && !chave) return { semChave: true };
    const daConta = deepseek ? null : conta;
    return {
      deepseek, conta: daConta, versao: versaoDoClaude(modelo)?.versao ?? null,
      preparar: () => {
        if (daConta) prepararConta(daConta);
        return { envConta: deepseek ? { CLAUDE_CONFIG_DIR: prepararPastaDoOpencode(home) } : ambienteDaConta(daConta), provedor: deepseek ? provedorDoOpencode(chave, modelo) : null };
      },
      // The window usage is only kept with accounts on: off, no new file.
      guardarUso: (janelas) => { if (janelas && ligado() && daConta) limites.gravar(raiz, daConta, janelas, agora()); },
      fraseDaConta: (limite) => fraseDoLimite(ligado() && daConta ? { ...limite, conta: daConta } : limite),
    };
  }

  // Instructions, memory and MCP of an input (chat or card stage). `perfil` says what goes in:
  // - `navegador`: 'conversa' (the one chosen in the conversation, with probe; offline, returns the name in `semNavegador`), 'nenhum' or
  //   `{ saida, perfil }` (the stage's own Chromium: the caller checks the folders, and here they are created);
  // - `prospeccaoDoDono`: the owner's prospecting MCP (the owner's Revy, in chat);
  // - `doAgente`: async () => ({ prefixo, servidores }), what belongs only to the Prospecting agent in chat, called at the usual point;
  // - `memoriaSoComAprende`: the stage only takes the notes with Learn on; chat always takes them;
  // - `orientacao`: 'assinatura', 'provedor' or null (the chat helpers orientation);
  // - `rotina` and `conexoes`: whether the input may get the rotina MCP and its connections;
  // - `equipe`: whether the input may ask another agent (equipe MCP, only in chat; goes when the person has an agent). The
  //   Prospecting agent does not ask: on the gateway it has no tool at all (ops/agent/config.mjs), and both engines give the same;
  // - `pesquisa`: internet search (pesquisa MCP). Only chat, for every agent and model; the card stage does not take it;
  // - `composioPorBusca`: Composio in search mode (two tools in place of one per app action; ops/connections/composio-search.mjs).
  // MCP key order (the parity test checks): connections, owner prospecting, browser, the Prospecting agent's,
  // memory, routine, team, search. On a repeated name the fixed ones win: the browser wins over prospecting and all win over connections.
  // System: agent instructions (with the Prospecting prompt first), memory, orientation.
  // - `doChat`: the tasks chat, or a routine born in it: it goes without `aprender`, which writes into the request of other inputs.
  async function extrasDaEntrada({ pessoa, agente, id, perfil }) {
    const m = mcpDaEntrada({ raiz, pessoa, agente: agente || REVY, env, busca: perfil.composioPorBusca === true });
    let mcpConfig = null, semNavegador = null;
    if (perfil.navegador === 'conversa') {
      const escolhido = ciclo.navegador(id);
      if (escolhido !== 'nenhum' && m.navegador) {
        const nome = NAVEGADORES.find((n) => n.id === escolhido)?.nome ?? escolhido;
        // The app's opens on demand: no probe. A misplaced profile (configMcp throws) counts as offline.
        let vivo = escolhido === SOB_DEMANDA;
        if (!vivo) try { vivo = (await disponiveis({ env })).find((n) => n.id === escolhido)?.ok === true; } catch { /* probe failed: treated as offline */ }
        if (vivo) try { mcpConfig = configMcp(escolhido, { env, home, raiz }); } catch (e) { vivo = false; console.error(`Painel: navegador ${escolhido}: ${e?.message ?? e}`); }
        if (!vivo) semNavegador = nome;
      }
    } else if (perfil.navegador?.saida && perfil.navegador?.perfil) {
      for (const pasta of [perfil.navegador.saida, perfil.navegador.perfil]) mkdirSync(pasta, { recursive: true });
      mcpConfig = configMcpDoQa({ saida: perfil.navegador.saida, perfil: perfil.navegador.perfil, env });
    }
    const prospeccao = perfil.prospeccaoDoDono === true;
    if (prospeccao) mcpConfig = { mcpServers: { ...configMcpProspeccao({ raiz, pessoa, env }), ...mcpConfig?.mcpServers } };
    let sistema = agente && agente !== REVY ? instrucoesDoAgente(raiz, pessoa, agente) : null;
    if (perfil.doAgente) {
      const { prefixo = null, servidores = null } = await perfil.doAgente();
      sistema = [prefixo, sistema].filter(Boolean).join('\n\n');
      if (servidores) mcpConfig = { mcpServers: { ...mcpConfig?.mcpServers, ...servidores } };
    }
    // "Learns with you": both memories go into the prompt (the worktree is not the private folder) and, with the key on, the `aprender` tool.
    const aprende = !quemAprende(raiz, pessoa, idDaEntrada(pessoa, agente || REVY)).erro;
    if (aprende || !perfil.memoriaSoComAprende) {
      const memoria = contextoParaClaudeCode(raiz, pessoa, agente || REVY);
      if (memoria) sistema = [sistema, memoria].filter(Boolean).join('\n\n');
    }
    // Who uses each skill (Settings): what is not this agent's goes said in the prompt and barred in settingsDaEntrada.
    const fora = skillsForaDoAgente(raiz, agente || REVY);
    if (fora.length) sistema = [sistema, `Estas skills não são suas, não as leia nem siga: ${fora.join(', ')}.`].filter(Boolean).join('\n\n');
    const nome = notaDoNome(raiz, agente);
    if (nome) sistema = [sistema, nome].filter(Boolean).join('\n\n');
    const noIdioma = regraDeIdioma(raiz, pessoa);
    if (noIdioma) sistema = [sistema, noIdioma].filter(Boolean).join('\n\n');
    if (perfil.orientacao) sistema = [sistema, orientacao(perfil.orientacao)].filter(Boolean).join('\n\n');
    const anota = aprende && perfil.doChat !== true;
    if (anota) mcpConfig = { mcpServers: { ...mcpConfig?.mcpServers, ...configMcpMemoria({ raiz, pessoa, agente: agente || REVY }) } };
    const rotina = perfil.rotina === true && moduloLigado('rotinas', raiz) && Boolean(agente) && agente !== REVY;
    if (rotina) mcpConfig = { mcpServers: { ...mcpConfig?.mcpServers, ...configMcpRotina({ raiz, pessoa, agente }) } };
    // Ask another agent: Revy and the agents the person uses (agentesDaPessoa). Without any agent, Revy goes without.
    let equipe = false;
    if (perfil.equipe === true) { try { equipe = agentesDaPessoa(lerPessoas(raiz)[pessoa], lerAgentes(raiz)).length > 0; } catch { equipe = false; } }
    if (equipe) mcpConfig = { mcpServers: { ...mcpConfig?.mcpServers, ...configMcpEquipe({ raiz, pessoa, agente: agente || REVY, conversa: id }) } };
    const pesquisa = perfil.pesquisa === true;
    if (pesquisa) mcpConfig = { mcpServers: { ...mcpConfig?.mcpServers, ...configMcpPesquisa({ raiz }) } };
    // The connections stay underneath: the fixed servers (browser, prospecting, memory, routine) win on a repeated name.
    const conexoes = perfil.conexoes ? Object.keys(m.servidores) : [];
    if (conexoes.length) mcpConfig = { mcpServers: { ...m.servidores, ...mcpConfig?.mcpServers } };
    return { mcpConfig, sistema, aprende: anota, prospeccao, rotina, equipe, pesquisa, conexoes, semNavegador };
  }

  // The settings of an input (chat or card stage), from what extrasDaEntrada built: the permissions of connections,
  // browser, prospecting, memory and routine, the approval hook (with the input and conversation session) and the
  // helpers one (`ajudantes`: `{ script, pasta, limite? }` or null) and the heavy turn one (`vez`: `{ script, pasta }` or null). Every input writes; the chat Prospecting agent has its own
  // configuration (`prospeccaoDoAgente`: `{ pastaDoAgente, raiz, mcp, webNativa }`), without terminal.
  function settingsDaEntrada({ p, soLeitura, pessoa, agente, id, extras, ajudantes, vez = null, prospeccaoDoAgente = null, rotina = null, vigiaNavegador = false }) {
    // Routine turn: the hook checks the action against what the person approved in it. Id or version out of format: keeps asking for the "yes".
    const daRotina = /^[a-z0-9-]{1,80}$/i.test(rotina?.id ?? '') && /^[0-9a-f]{1,64}$/.test(rotina?.versao ?? '') ? ['--rotina', rotina.id, '--rotina-versao', rotina.versao] : [];
    const sessao = { repoTravado: p.ub, soLeitura, navegador: Boolean(extras.mcpConfig?.mcpServers.navegador), vigiaNavegador, prospeccao: extras.prospeccao, aprende: extras.aprende, rotina: extras.rotina, equipe: extras.equipe, pesquisa: extras.pesquisa, tarefas: extras.tarefas === true, conexoes: extras.conexoes, aprovacao: { script: HOOK_APROVACAO, args: ['--raiz', raiz, '--estado', estadoPassos(), '--entrada', idDaEntrada(pessoa, agente || REVY), '--sessao', id, ...(extras.doChat ? ['--so-le'] : []), ...daRotina] }, ajudantes, vez, node: process.execPath, script: HOOK, reposDir };
    const feitas = extras.travado ? configuracaoDoChatDeTarefas({ ...sessao, raiz }) : prospeccaoDoAgente ? configuracaoDoAgenteProspeccao({ ...sessao, ...prospeccaoDoAgente }) : configuracaoDaSessao({ ...sessao, escrita: true });
    return semAsSkillsDeFora(feitas, skillsForaDoAgente(raiz, agente || REVY));
  }

  // A skill that is not the agent's: neither by reading nor by terminal (the `deny` also applies in helpers).
  const semAsSkillsDeFora = (s, fora) => (fora.length ? { ...s, permissions: { ...s.permissions, deny: [...(s.permissions?.deny ?? []), ...fora.flatMap((x) => [`Read(//**/Skills/${x}/**)`, `Edit(//**/Skills/${x}/**)`, `Bash(*Skills/${x}*)`])] } } : s);

  // A Claude Code turn failure, read the same way in chat and card stage (the limit stays with the caller: 429 in
  // chat, back to queue on the card). `lancou`: `rodar` threw (`falha` is the error) or returned with `erro` (`falha` is the result);
  // the texts that count as login differ between the two. Returns `{ tipo: 'chave' | 'login' | 'outro', frase }`. A login that
  // failed in the result checks the account state again, for the right tip; `dica()` is the login one when rodar threw.
  // The expired login: the named account takes its tip; in the app, the app tip; otherwise, the selector sentence.
  const fraseDoLogin = (conta, dica, nunca = false) => (nunca && conta === 'pessoal' && dica !== DICA_LOGIN_APP ? SEM_LOGIN : ligado() && conta !== 'pessoal' ? `O login da conta ${conta} expirou. ${dica}` : dica === DICA_LOGIN_APP ? `O login do Claude expirou. ${dica}` : LOGIN_EXPIROU);
  // `modelo`: the turn's ref; the sentence says its name as the selector shows (an Ember that failed does not become "Claude"). The provider's
  // definitive 4xx (model down, request does not pass) is `tipo: 'modelo'`: repeating does not solve, the sentence says to switch.
  async function falhaDoClaude(falha, { lancou, deepseek, conta, dica, modelo }) {
    const nome = nomeDoModelo(modelo, env);
    // Before login: the CLI text for an account without that model also mentions /login.
    const cru = (lancou ? falha?.message : falha?.erro) ?? '';
    if (!deepseek && contaSemOModelo(cru)) return { tipo: 'modelo', frase: fraseDaFalhaDefinitiva(cru, modelo, env) };
    if (lancou) {
      const texto = falha?.message ?? '';
      if (deepseek && /api key|auth|401|403/i.test(texto)) return { tipo: 'chave', frase: CHAVE_RECUSADA };
      if (!deepseek && /login|auth|credential/i.test(texto)) return { tipo: 'login', frase: fraseDoLogin(conta, await dica()) };
      const definitiva = fraseDaFalhaDefinitiva(texto, modelo, env);
      if (definitiva) return { tipo: 'modelo', frase: definitiva };
      return { tipo: 'outro', frase: `O ${nome} não conseguiu responder. Tente novamente.` };
    }
    const texto = falha?.erro ?? '';
    if (deepseek && /api key|auth|401|403/i.test(texto)) return { tipo: 'chave', frase: CHAVE_RECUSADA };
    if (/login|api key|auth/i.test(texto)) {
      const e2 = await estado({ forcar: true, conta });
      return { tipo: 'login', frase: fraseDoLogin(conta, e2.dica) };
    }
    // The raw CLI text stays in the dashboard log; on screen, only what to do.
    console.error(`Painel: o Claude Code terminou com erro (${nome}): ${texto}`);
    const definitiva = fraseDaFalhaDefinitiva(texto, modelo, env);
    if (definitiva) return { tipo: 'modelo', frase: definitiva };
    return { tipo: 'outro', frase: `O ${nome} não conseguiu terminar. Tente de novo.` };
  }

  // The conversation steps (the file the screen reads live, ops/agent/steps.mjs). `passo(e)` writes an event and `aoEvento` is what
  // goes to `rodar`; `inicio` and `fim` stay with the caller (in chat `fim` comes after `fechar`). In chat every event
  // goes to the steps. In the stage (`etapa: true`, with `daEsteira`, the orchestrator's aoEvento), the live text (`parcial`) goes only
  // to the steps; `turno` clears the partial on screen, because the speech already entered the conversation, and goes on to the pipeline with the rest.
  function passosDoTurno(id, { etapa = false, daEsteira = null, turno = null } = {}) {
    const passo = (e) => { const t = agora(); turno?.evento(e, t); registrarPasso(estadoPassos(), id, e, { agora: t, segredos: segredos() }); };
    const aoEvento = etapa
      ? (e) => { if (e.tipo === 'parcial') return passo(e); passo(e.tipo === 'turno' ? { tipo: 'parcial', texto: '' } : e); daEsteira?.(e); }
      : passo;
    return { passo, aoEvento };
  }
  const apelidos = () => { try { return JSON.parse(readFileSync(join(raiz, 'config', 'claude-repos.json'), 'utf8')); } catch { return {}; } };

  // The repo the message cites that is not the conversation's, cloned for reading: { nome, slug, pasta }. Without clone, without `pasta`. Never throws.
  async function outroRepo(texto, repo, { soLeitura, donos }) {
    try {
      const achado = acharRepo(texto, { local: listarLocais(reposDir), apelidos: apelidos(), soLeitura, donos });
      if (!achado || achado.nome === repo?.nome) return null;
      const pasta = join(reposDir, achado.nome);
      try { await clonar({ nome: achado.nome, repo: achado.repo, reposDir, executar, donos, soLeitura }); } catch { return { nome: achado.nome, slug: achado.repo ?? null, pasta: null }; }
      return { nome: achado.nome, slug: achado.repo ?? repoValido(/github\.com[/:]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?$/.exec(remotoDe(pasta))?.[1]), pasta };
    } catch { return null; }
  }

  // `modelo`: 'claude-code' or 'claude-code:<version>' (subscription, by account), or 'claude-code-deepseek' (OpenCode Go, without account or login).
  // `skill` (with `chamada`), `projeto` and `resumo`: the same notes and checks as the gateway chat (conversation-context.mjs),
  // with absolute path; their folders go in as read-only --add-dir.
  // Attachments: the same as the agent chat (saved by /api/arquivos/enviar). Claude Code receives the absolute path and opens with Read.
  // Applies to sending and to the midway message: the same format, the same refusals.
  function conferirMensagem({ texto, anexos, pessoa }) {
    let arquivos = [];
    if (anexos !== undefined && anexos !== null) {
      if (!Array.isArray(anexos) || anexos.length > MAX_ANEXOS || anexos.some((n) => typeof n !== 'string' || !NOME_GERADO.test(n))) throw erro(400, 'Anexos inválidos.');
      arquivos = [...new Set(anexos)].map((n) => localizarArquivo(raiz, pessoa, n));
      if (arquivos.some((a) => !a)) throw erro(400, 'Anexos inválidos.');
    }
    if (arquivos.length && typeof texto === 'string' && !texto.trim()) texto = arquivos.length === 1 ? 'Veja o anexo.' : 'Veja os anexos.';
    if (typeof texto !== 'string' || !texto.trim() || semFormatoDoPainel(texto).length > LIMITE_TEXTO) throw erro(400, 'Texto inválido.'); // the limit is for what the owner wrote
    try { validarTexto(texto); } catch (e) { throw erro(400, e.message); }
    return { texto, arquivos };
  }

  // The attachment is saved in the person's folder, and --restricted ties Read to the work folders: it goes to the input folder.
  function anexosDaEntrada(pessoa, agente, arquivos) {
    const id = agente || REVY;
    levarFotosAoAgente(raiz, pessoa, idDaEntrada(pessoa, id), arquivos.map((a) => a.nome), { tudo: true });
    return id === REVY ? arquivos.map((a) => a.caminho) : arquivos.map((a) => join(pastaDaEntrada(raiz, pessoa, id), 'arquivos', a.nome));
  }

  // `ouvirNoMeio` (the dashboard chat; the chat routine does not): the process runs with the input open and the message the owner writes with
  // the turn in progress enters at the next pause between steps (mensagemNoMeio). The return carries `noMeio` (those Claude read, in order, for
  // the conversation to store between question and reply) and `naoLidas` (those it did not get to read: the dashboard sends them as the next turn).
  // Resume after the dashboard restarts (resume-chat.mjs): `nota` goes before the request (progress keeps the owner's text);
  // `meioAntes` are the midway ones of the cut turn, which enter the conversation before the reply, as read; `aoMeio(list)` receives the
  // midway ones on each change (arrived, was read), for the dashboard to keep the running turn on disk.
  // `tarefas` (chat-tasks-api.mjs, paraOTurno): the conversation handles the team tasks. With the terminal off it only reads, and changes go through the tarefa_* tools,
  // which count while this turn runs. The one passing it is the owner message route and its resume; no other turn has the tools.
  // `canal`: where the request came from, for the Monitor screen (null: does not count).
  const enviar = async (pedido) => comTurno({ pessoa: pedido?.pessoa, agente: pedido?.agente, modelo: pedido?.modelo ?? CLAUDE_CODE.ref, sessao: String(pedido?.conversa).toLowerCase(), conversa: pedido?.conversa, canal: pedido?.canal === undefined ? (pedido?.rotina ? 'rotina' : 'painel') : pedido.canal, rotina: pedido?.rotina?.id }, (turno) => (isOpenSourceId(raiz, pedido?.agente) ? talkTo(pedido, turno) : rodarTurno(pedido, turno)));
  // The open source agent: its own restricted run, with only its reading tools (ops/open-source/talk.mjs). No memory, project, skill,
  // account or attachment of the owner enters it, whatever the page sent. The model, effort and account are the ones of its card.
  async function talkTo({ texto, conversa, pessoa, anexos, agente, rotina = null, resumo = null, canal }, turno) {
    // Only the owner's own message in the dashboard: never a routine, a summary, a channel or another agent.
    if (rotina || resumo || canal !== undefined || lerPessoas(raiz)[pessoa]?.dono !== true) throw erro(409, NO_CHAT);
    const { texto: said, arquivos } = conferirMensagem({ texto, anexos, pessoa }), message = semFormatoDoPainel(said).trim();
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    if (arquivos.length) throw erro(400, 'Este agente não lê anexos.');
    const engine = openSource(), card = lerAgentes(raiz)[agente].openSource, conta = card.account, id = conversa.toLowerCase(), trava = `${pessoa}:${id}`;
    if (!engine || !moduloLigado('openSource', raiz)) throw erro(503, 'O agente ainda não está no ar. Tente de novo em um minuto.');
    if (!contas(raiz).contas.some((c) => c.nome === conta)) throw erro(400, 'Conta do Claude desconhecida.');
    const login = await estado({ forcar: true, conta });
    if (login.estado !== 'logado') throw doProduto(503, login.estado === 'ausente' ? login.dica : fraseDoLogin(conta, login.dica, login.nunca));
    const before = historico ? (await historico(pessoa, id, { limite: 25 }).catch(() => [])).filter((m) => typeof m?.texto === 'string' && m.texto.trim()).map((m) => ({ from: m.papel === 'user' ? 'maintainer' : 'you', text: semFormatoDoPainel(m.texto).trim() })) : [];
    // The page may have saved the message already: it goes as the request, not as the past.
    if (before.at(-1)?.from === 'maintainer' && before.at(-1).text === message) before.pop();
    if (ocupados.has(trava)) throw busyChat(OCUPADA);
    const soltarVaga = vagas.tentar();
    if (!soltarVaga) throw erro(503, SEM_VAGA_DO_CLAUDE);
    const parar = new AbortController(), modelo = `${CLAUDE_CODE.ref}:${card.model}`, { guardarUso, fraseDaConta } = motorDoTurno({ modelo, conta });
    const entrada = { dono: pessoa, conversa: id, texto: message, desde: agora(), parar, fase: 'rodando', conta, esforco: card.effort, modelo, agente, ouvindo: false, meio: [], espera: [] };
    ocupados.set(trava, entrada);
    turno.abrir(entrada.desde);
    falhas.limpar(pessoa, id);
    const { passo, aoEvento } = passosDoTurno(id, { turno }), gasto = gastoDoTurno({ pessoa, conversa: id, modelo, turno });
    try {
      passo({ tipo: 'inicio' });
      let r;
      try { r = gasto.contar(await engine.talk({ agent: agente, conversation: id, message, history: before, onEvent: aoEvento, signal: parar.signal })); } catch (e) {
        gasto.contar(e);
        if (e?.cancelado || parar.signal.aborted) return { mensagem: '_Parado a pedido._', parado: true, custo: null, modelo, conta };
        if (e?.status) throw e;
        r = e;
      }
      guardarUso(r?.janelas);
      if (r?.limite) throw erro(429, fraseDaConta(r.limite));
      if (r instanceof Error || r?.erro) {
        const f = await falhaDoClaude(r, { lancou: r instanceof Error, deepseek: false, conta, modelo, dica: () => login.dica });
        turno.porque(f, r?.message ?? r?.erro);
        throw doProduto(502, f.frase);
      }
      return { mensagem: mascarar(r.texto || '(sem texto)', segredos()), custo: null, modelo, uso: r.uso, conta };
    } catch (e) { falhas.anotar(pessoa, id, e?.message ?? String(e)); throw e; } finally { passo({ tipo: 'fim' }); soltarTrava(trava, entrada); soltarVaga(); await gasto.gravar(); }
  }
  async function rodarTurno({ texto, conversa, esforco, pessoa, conta = 'pessoal', anexos, modelo = CLAUDE_CODE.ref, agente = null, skill = null, chamada = false, projeto = null, resumo = null, ouvirNoMeio = false, nota: notaDeFora = null, meioAntes = [], aoMeio = null, aoProcesso = null, rotina = null, tarefas = null }, turno) {
    let arquivos;
    ({ texto, arquivos } = conferirMensagem({ texto, anexos, pessoa }));
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    if (esforco !== undefined && esforco !== null && !CLAUDE_CODE.esforcos.includes(esforco)) throw erro(400, 'Esforço indisponível para o Claude.');
    if (!ehClaudeCode(modelo)) throw erro(400, 'Modelo indisponível para o Claude.');
    // Project closed to the person, skill or project that does not exist and crooked summary: refuses before running, as on the gateway.
    if (resumo !== null && resumo !== undefined) conferirResumo(resumo);
    exigirSemResumo(raiz, agente, resumo);
    const doProjeto = projeto !== null && projeto !== undefined ? projetoDaConversa(raiz, projeto, pessoa, agente) : null;
    const notasDoContexto = [
      ...(doProjeto ? [notaDoProjeto(doProjeto, { base: raiz })] : []),
      ...(resumo ? [notaDoResumo(resumo)] : []),
      ...(skill !== null && skill !== undefined ? [notaDaSkill(raiz, skill, { chamada, base: raiz, agente: agente || REVY })] : []),
    ];
    const pastasLidas = pastasDoContexto(raiz, { skill, projeto: doProjeto });
    // DeepSeek: the OpenCode key in place of login; without account, without subscription limit and with its own folder (accounts.mjs).
    const motor = motorDoTurno({ modelo, conta });
    if (motor.semChave) throw doProduto(503, SEM_CHAVE_DO_DEEPSEEK);
    const { deepseek, versao, guardarUso, fraseDaConta } = motor;
    conta = motor.conta;
    if (!deepseek && !contas(raiz).contas.some((c) => c.nome === conta)) throw erro(400, 'Conta do Claude desconhecida.');
    const id = conversa.toLowerCase(), trava = `${pessoa}:${id}`;
    if (ocupados.has(trava)) throw busyChat(OCUPADA);
    // Card conversation (marked by rodarEtapa in the cycle state), with or without a stage running: never through the common route.
    if (naEtapa(id) || ciclo.estadoDe(id)?.card != null) throw erro(409, DO_CARD);
    const login = deepseek ? { estado: 'logado', dica: '' } : await estado({ forcar: true, conta });
    if (login.estado !== 'logado') throw doProduto(503, login.estado === 'ausente' ? login.dica : fraseDoLogin(conta, login.dica, login.nunca));
    // The login check takes seconds: the account may have been removed in the meantime, and prepararConta would recreate the
    // folder. From here to ocupados.set there is no await, so removing after this already falls into emUso's 409.
    if (!deepseek && !contas(raiz).contas.some((c) => c.nome === conta)) throw erro(400, 'Conta do Claude desconhecida.');
    // Another send in the same conversation may have passed the first check and taken the lock during login (as in resumir):
    // without checking again, both would start a `claude --resume` on the same session.
    if (ocupados.has(trava)) throw busyChat(OCUPADA);
    if (naEtapa(id) || ciclo.estadoDe(id)?.card != null) throw erro(409, DO_CARD);
    const { envConta, provedor } = motor.preparar();

    const parar = new AbortController();
    // phase: 'rodando' (Claude works; stop cuts) or 'fechando' (gate and merge; stop has nothing to cut).
    // What the owner wrote, without the dashboard instruction (comFormatoDoPainel): that is what progress shows as their speech and what
    // picks repo, PR and title. The whole request goes only to Claude.
    const doDono = semFormatoDoPainel(texto);
    const entrada = { dono: pessoa, conversa: id, texto: doDono, desde: agora(), parar, fase: 'rodando', conta, esforco: esforco ?? null, modelo, agente: agente && agente !== REVY ? agente : null };
    // Midway messages. `ouvindo`: from start until this turn's last `claude` exits. `controle`: that of the live process (null
    // while it has not opened, or between the one that did not find the session and the one that restarts). `espera`: arrived without an open process; they go in
    // when it opens. `meio`: all, in order, with `entregue` (is in its stdin) and `lida` (it read: the echo came back).
    Object.assign(entrada, { ouvindo: ouvirNoMeio, controle: null, espera: [], meio: [] });
    for (const m of Array.isArray(meioAntes) ? meioAntes : []) {
      if (typeof m?.id === 'string' && typeof m.texto === 'string') entrada.meio.push({ id: m.id, texto: m.texto, anexos: Array.isArray(m.anexos) ? m.anexos.filter((a) => typeof a === 'string') : [], quando: Number.isFinite(m.quando) ? m.quando : agora(), entregue: true, lida: true });
    }
    entrada.mudouMeio = typeof aoMeio === 'function'
      ? () => { try { aoMeio(entrada.meio.map(({ id: idm, texto: t, anexos: a, quando, lida }) => ({ id: idm, texto: t, anexos: a, quando, lida }))); } catch { /* saving to disk never brings down the turn */ } }
      : () => {};
    const lerNoMeio = (c) => {
      entrada.controle = c;
      for (const m of entrada.espera.splice(0)) m.entregue = c.enviar(m.pedido, m.id) === true;
    };
    // The inline turn (midturn.mjs): where each midway message was read, the thought that becomes a reply and the reminder. It is what
    // the stored conversation uses to stay in time order; the screen cuts the same, with the steps (steps.mjs, juntar).
    const meio = criarMeioDoTurno({ mensagens: () => entrada.meio, controle: () => (entrada.ouvindo ? entrada.controle : null), pode: () => entrada.fase === 'rodando' && !parar.signal.aborted });
    const leu = (idm) => {
      if (!meio.leu(idm)) return;
      escrevendo = false;
      // What it had just said, whole: the screen only has the piece that arrived live.
      const dito = separarResumo(meio.cortesValidos().at(-1).parcial).resposta.trim();
      passo({ tipo: 'lida', id: idm, ...(dito && !soNadaAFazer(dito) && { texto: dito }) });
      entrada.mudouMeio();
    };
    const doMeio = (lidas) => entrada.meio.filter((m) => m.lida === lidas).map(({ id: idm, texto: t, anexos: a, quando }) => ({ id: idm, texto: t, ...(a.length && { anexos: a }), quando }));
    const cortesValidos = meio.cortesValidos;
    // `partes`: the exchange in time order, [{ fala } | { meio: id }], only when some read one cut the turn (server.mjs writes so).
    // Did Claude get to work on this turn? Then it read the other engine's note, even if the turn fails or stops later.
    let trabalhou = false;
    let escrevendo = false; // text coming out after the last read message
    const comMeio = (r) => {
      if (r.parado) { const voltam = semRespostaAoParar(cortesValidos(), escrevendo); for (const m of entrada.meio) if (voltam.has(m.id)) m.lida = false; }
      const noMeio = doMeio(true), naoLidas = doMeio(false);
      const partes = noMeio.length ? partesDoTurno(cortesValidos(), r.mensagem ?? '').map((x) => (x.tipo === 'meio' ? { meio: x.id } : { fala: mascarar(separarResumo(x.texto).resposta, segredos()) })) : [];
      if (partes.length) partes[partes.findLastIndex((x) => 'fala' in x)].fala = r.mensagem ?? '';
      const saida = { ...r, ...(noMeio.length && { noMeio }), ...(naoLidas.length && { naoLidas }), ...(partes.length > 1 && { partes }) };
      // What leaves the turn becomes missing for the gateway (seen-per-engine.mjs).
      visto.respondeu('claude', id, trocaDe(doDono, saida), segredos(), { emDia: !saida.parado || trabalhou });
      return saida;
    };
    // The `claude` process global slot is taken right before ocupados.set: from here to try there is no throw, and finally releases it.
    const soltarVaga = vagas.tentar();
    if (!soltarVaga) throw erro(503, SEM_VAGA_DO_CLAUDE);
    ocupados.set(trava, entrada);
    turno.abrir(entrada.desde);
    falhas.limpar(pessoa, id);
    const { passo, aoEvento: gravarEvento } = passosDoTurno(id, { turno });
    const aoEvento = (e) => { trabalhou ||= ehTrabalho(e); if ((e?.tipo === 'parcial' || e?.tipo === 'texto') && String(e.texto ?? '').trim()) escrevendo = true; const antes = meio.evento(e); if (antes) gravarEvento(antes); gravarEvento(e); };
    // Prospecting agent run (MCP token): closes as soon as claude ends and, failing that, in finally.
    let execProsp = null, notaDoCartao = null, doTurno = null, tmpDaCaixa = null, pastaDoRestrito = null;
    const gasto = gastoDoTurno({ pessoa, conversa: id, modelo, turno });
    const soltarExecucao = async (estado) => { if (execProsp) { const e = execProsp; execProsp = null; try { await fecharExecucao(prospeccaoDoPainel.banco, e.id, estado); } catch (err) { console.error(`Painel: não fechei a execução da prospecção: ${err?.message ?? err}`); } } };
    try {
      // Repo: the conversation's (fixed from the first message) or what the message cites; without any, the brain.
      const salvo = ciclo.estadoDe(id);
      let repo = null, semClone = null;
      // A state with only the release (Release before the first message) has no repo yet: goes on to find it (final review, I1).
      // Client repos (config/cliente.json): the read-only ones and the accounts the common conversation accepts.
      const { soLeitura: listaSL = [], donos = [] } = lerCliente(raiz).repos ?? {};
      const soLeitura = listaSoLeitura(listaSL);
      const porPasta = (nome) => soLeitura.find((s) => nomeDaPasta(s).toLowerCase() === String(nome).toLowerCase()) ?? null;
      if (salvo && salvo.nome !== undefined) repo = salvo.nome === null ? null : { nome: salvo.nome, repoTravado: salvo.repoTravado, slug: salvo.slug ?? null };
      else {
        let achado = acharRepo(doDono, { local: listarLocais(reposDir), apelidos: apelidos(), soLeitura, donos });
        // In the tasks chat the cited repo may not even exist yet: without the clone the conversation goes on, and the task resolves its repo.
        if (achado && tarefas) {
          try { await clonar({ nome: achado.nome, repo: achado.repo, reposDir, executar, donos, soLeitura }); }
          catch (e) { console.error(`Painel: não clonei ${achado.nome} para ler: ${e.message}`); semClone = achado.nome; achado = null; }
        }
        if (achado) {
          try { await clonar({ nome: achado.nome, repo: achado.repo, reposDir, executar, donos, soLeitura }); }
          catch (e) { throw erro(400, `Não consegui preparar o repo ${achado.nome}: ${e.message}`); }
          // A read-only repo is also recognized by remote: a clone under another name gets the same push lock.
          let ub = slugSoLeitura(achado.repo, soLeitura) ?? porPasta(achado.nome);
          if (!ub) {
            ub = remotoSoLeitura(remotoDe(join(reposDir, achado.nome)), soLeitura);
            if (ub) { try { await clonar({ nome: achado.nome, repo: achado.repo, reposDir, executar, repoTravado: true, donos, soLeitura }); } catch (e) { throw erro(400, `Não consegui travar o repo ${achado.nome}: ${e.message}`); } }
          }
          repo = { nome: achado.nome, repoTravado: Boolean(ub), slug: ub ?? achado.repo ?? null };
        }
      }
      // The read-only repo is fetched by the server on each message (fetch only); Claude only reads. Failing does not prevent the conversation.
      const slugUB = repo?.repoTravado ? (slugSoLeitura(repo.slug, soLeitura) ?? porPasta(repo.nome)) : null;
      let semPull = null;
      if (repo?.repoTravado) {
        const a = slugUB ? await atualizar({ pasta: join(reposDir, repo.nome), slug: slugUB, executar }) : { ok: false, motivo: 'o repo saiu de repos.soLeitura' };
        if (!a.ok) semPull = a.motivo || 'motivo desconhecido';
      }
      // Existing PR (final review, I4): only the first released message picks the PR, in a repo with a known slug; the conversation's own
      // draft PR does not count. Checked here (theirs, open, not from a fork, unprotected head). Refused becomes a
      // notice and the message runs on the conversation branch. Another PR after it is fixed is ignored with a notice.
      let pr = null, avisoPR = null;
      const est = ciclo.estadoDe(id);
      const slug = repo ? (repo.repoTravado ? slugUB : (repo.slug ?? est?.slug ?? null)) : null;
      // Full access always (19 Dec 2026): the first message (or the first of a conversation that was read only) picks the PR.
      const primeiraLiberada = est?.modoVisto !== 'escrita';
      let citada = !tarefas && slug && (primeiraLiberada || est?.pr) ? acharPR(doDono, slug) : null;
      if (citada && est?.prAberta && String(est.prAberta).endsWith(`/pull/${citada}`)) citada = null;
      if (citada && est.pr && citada !== est.pr.numero) avisoPR = `Esta conversa já trabalha na PR #${est.pr.numero}; para a PR #${citada}, abra uma conversa nova.`;
      else if (citada && !est.pr) {
        const c = await conferir({ slug, numero: citada, executar });
        if (c.ok) pr = c; else avisoPR = `Não vou trabalhar na PR #${citada}: ${c.motivo}. Segui na branch da conversa.`;
      }
      // The tasks conversation may talk about another repo: it goes in only for reading, and the task asked in this message is in it.
      const outro = tarefas && !semClone ? await outroRepo(doDono, repo, { soLeitura, donos }) : null;
      if (outro?.pasta) pastasLidas.push(outro.pasta);
      const titulo = doDono.split('\n')[0];
      // Whoever does not see all projects: read with the conversation lock already set, so a change from here on stops the turn
      // (pararQuemPerdeu). The brain clone has all of them.
      const restrito = recorteDe(raiz, { pessoa, agente: agente || REVY });
      if (restrito && repo && ehCloneDoBrain(raiz, join(reposDir, repo.nome), repo.slug)) throw erro(403, SEM_O_BRAIN);
      // Desktop app without Full access (`terminal: false`): Claude Code without Bash and never free (claudeNoChat).
      const semShell = lerCliente(raiz).terminal !== true;
      // The Developer's tasks chat with `esteira.terminal` (owner's decision, 26 Dec 2026): Revy's free shell, only in the owner's own message. The routine,
      // another person, the agent with chosen projects and the machine without a terminal stay read only.
      const terminal = Boolean(tarefas) && !rotina && !semShell && !restrito && ehDono(raiz, pessoa) && terminalDoChat(raiz, agente);
      // With the tasks chat on, every turn of this agent without `terminal` only reads, also what is not the owner's speech (routine, presentation): otherwise
      // a routine created in the conversation would run with the terminal the conversation does not have. `soLe`: the routine born in it, even after turned off.
      // `doChat` also keeps the connections asking for the "yes" and `aprender` out, with the terminal or without, and what changes in a repo in a draft PR (`soPR`).
      // A routine from before the chat became the default goes on with the older flow's permissions, but what it changes in a repo is a draft PR too.
      const deAntes = rotinaDeAntesDoChat(raiz, agente, rotina), doChat = !deAntes && (Boolean(tarefas) || chatLigado(raiz, agente) || rotina?.soLe === true), travado = doChat && !terminal;
      let p;
      try { p = await ciclo.preparar({ conversa: id, repo, titulo, pr, restrito, terminal, soPR: doChat || deAntes }); }
      catch (e) {
        if (!pr) throw e;
        avisoPR = `Não vou trabalhar na PR #${pr.numero}: ${e.message} Segui na branch da conversa.`;
        pr = null;
        p = await ciclo.preparar({ conversa: id, repo, titulo, pr: null, restrito, terminal, soPR: doChat || deAntes });
      }
      passo({ tipo: 'inicio' });
      // Every conversation writes (full access, owner's decision of 19 Dec 2026). Revy has a free shell, without sandbox
      // (request of 01 Dec 2026; read-only repo too). An agent that is not Revy writes, but never in free mode (whole
      // dashboard environment, with the Composio keys), except the tasks chat with `terminal`.
      const ehAgente = Boolean(agente && agente !== REVY);
      const livre = terminal || (!ehAgente && !semShell && !travado);
      // With the chat off, the agent this routine called would have no way to know the request came from it (delegation.mjs, vemDoChat): it does not call.
      const soLeSemChat = rotina?.soLe === true && !chatLigado(raiz, agente);
      // Prospecting agent: profile without terminal (own settings and tools); its MCP only with the module on and the database at hand.
      const ehProspeccao = ehAgente && tipoDoAgente(lerAgentes(raiz)[agente]) === 'prospeccao';
      const pastaPropria = pastaDaEntrada(raiz, pessoa, agente || REVY);
      mkdirSync(pastaPropria, { recursive: true });
      const pastaProspeccao = ehProspeccao ? pastaPropria : null;
      const caixa = Boolean(restrito) && !semShell && !travado && !ehProspeccao && temCaixa();
      if (restrito) pastaDoRestrito = pastaPropria;
      // In the box the server temporaries vanish: this is the turn's, and leaves with it.
      if (caixa) tmpDaCaixa = mkdtempSync(join(tmpdir(), 'revy-caixa-'));
      const envDaCaixa = caixa ? { TMPDIR: tmpDaCaixa, CLAUDE_CODE_TMPDIR: tmpDaCaixa, npm_config_cache: join(tmpDaCaixa, 'npm'), NODE_USE_ENV_PROXY: '1' } : null;
      // `subagentes` module: chat opens helpers (Agent), with the subscription model choice or the provider's same one.
      const ajudantes = moduloLigado('subagentes', raiz);
      // Browser chosen in the conversation: offline, the message runs without it, and Claude and the owner are told. The connections
      // (Composio, direct logins, browser) are those the single rule gives this input, Revy included. The owner's prospecting
      // always goes, with or without browser (the dispatch goes out with Claude as the default model). An agent that is not Revy: its
      // instructions (AGENTE.md) and only the accounts the owner gave it. `rotinas` module: only the conversation of a non-Revy agent gets
      // propor_cron (Revy creates routines through the gateway; Revy's routine runs with shell and the owner's scheduled one is saved without "yes").
      // Composio goes in search mode: two names in place of one per app action (they were 426 on Revy, 20 Dec 2026).
      const extras = await extrasDaEntrada({ pessoa, agente, id, perfil: {
        navegador: 'conversa', prospeccaoDoDono: !ehAgente && ehDono(raiz, pessoa), memoriaSoComAprende: false,
        orientacao: ajudantes ? (provedor ? 'provedor' : 'assinatura') : null, rotina: true, equipe: !ehProspeccao && !soLeSemChat, pesquisa: true, conexoes: true, composioPorBusca: true, doChat,
        doAgente: ehProspeccao ? async () => {
          mkdirSync(pastaProspeccao, { recursive: true });
          const prefixo = promptDoAgente({ nome: lerAgentes(raiz)[agente].nome });
          if (!(prospeccaoDoPainel?.banco && moduloLigado('prospeccao', raiz))) return { prefixo };
          // Read before opening the new round: what the owner decided on the card since the last reply goes at the start of the request.
          try { notaDoCartao = await notaDasDecisoes(prospeccaoDoPainel.banco, { agente, conversa: id }); } catch { /* without note: the turn goes on */ }
          // A second request of the same agent gives 409 here (the database unique index), the same as any 409 of the route.
          execProsp = await abrirExecucao(prospeccaoDoPainel.banco, { agente, conversa: id, pessoa });
          // The token goes only in --mcp-config, which rodar writes to a 0600 file; never in argv or log.
          return { prefixo, servidores: configMcpDoAgenteDeProspeccao({ execucao: execProsp.id, token: execProsp.token, porta: prospeccaoDoPainel.porta, perfil: 'dono' }) };
        } : null,
      } });
      const { semNavegador } = extras;
      Object.assign(extras, { travado, doChat, tarefas: terminal });
      if (tarefas) {
        doTurno = tarefas.abrir({ falas: () => [doDono, ...entrada.meio.map((m) => semFormatoDoPainel(m.texto))], anexos: arquivos.length, repo: () => outro?.slug ?? slug ?? ciclo.estadoDe(id)?.slug ?? null });
      }
      const mcpConfig = doTurno ? { mcpServers: { ...extras.mcpConfig?.mcpServers, ...doTurno.servidores } } : extras.mcpConfig;
      const sistema = [extras.sistema, ...(tarefas ? [terminal ? REGRA_DO_CHAT_COM_TERMINAL : REGRA_DO_CHAT] : []), notaDaPasta(pastaPropria)].filter(Boolean).join('\n\n');
      const settingsDoTurno = soLeituraEm(settingsDaEntrada({ p, soLeitura, pessoa, agente, id, extras, rotina, vigiaNavegador: true,
        ajudantes: ajudantes ? { script: HOOK_AJUDANTES, pasta: pastaDosAjudantes(raiz) } : null,
        prospeccaoDoAgente: ehProspeccao ? { pastaDoAgente: pastaProspeccao, raiz, mcp: execProsp !== null, webNativa: !provedor } : null }), pastasLidas);
      const doAgente = ehAgente ? semReescreverOAgente(settingsDoTurno, pastaPropria) : settingsDoTurno;
      const settings = !restrito ? doAgente : configuracaoDoRestrito(doAgente, { cwd: p.cwd, pasta: pastaPropria, tmp: tmpDaCaixa, raiz, reposDir, caixa, lidas: pastasLidas, gitDoClone: repo ? join(reposDir, repo.nome, '.git') : null, extras: [nodeDaHome()] });
      // The Prospecting agent has no commit note: it writes in its folder and the commit is not its own.
      const nota = ehProspeccao || travado ? (travado && p.terminalMudou ? NOTA_PERDEU_O_TERMINAL : null) : restrito ? NOTA_DO_RESTRITO(p.branch, { caixa, brain: !repo }) : semShell ? NOTA_SEM_SHELL(p.branch, comoLigarOTerminal({ raiz, env })) : NOTA(p.cwd, p.branch, livre, !repo, env.BRAIN_SUPERVISOR === 'docker', !tarefas, p.soPR);
      const avisos = [...((p.terminalMudou || (p.nota ?? p.primeira)) && nota ? [nota] : []), ...(p.aviso ? [`[Painel: ${p.aviso}]`] : []), ...(semNavegador ? [`[Painel: o navegador ${semNavegador} não respondeu; esta mensagem rodou sem navegador.]`] : [])];
      if (ciclo.consumirParado(id)) avisos.unshift(NOTA_PARADO);
      if (typeof notaDeFora === 'string' && notaDeFora) avisos.unshift(notaDeFora);
      if (arquivos.length) avisos.push(notaDeAnexosDoClaude(anexosDaEntrada(pessoa, agente, arquivos)));
      if (notaDoCartao) avisos.push(notaDoCartao);
      if (semClone) avisos.push(`[Painel: não consegui baixar o repo ${semClone} para você ler.]`);
      if (outro?.pasta) avisos.push(`[Painel: o repo ${outro.nome}, só para leitura, está em ${outro.pasta}.]`);
      const dasTarefas = tarefas ? await tarefas.nota() : '';
      if (dasTarefas) avisos.push(dasTarefas);
      avisos.push(...notasDoContexto);
      // A new session in a conversation that already has messages in the database (switched engine in the selector): the last ones go before everything, only
      // the text and only from this person's conversation (conversation-history.mjs). A new conversation has nothing to tell and goes on the same.
      const doBanco = p.primeira ? await lerNotaDoHistorico(historico, { pessoa, conversa: id, atual: doDono, segredos: segredos() }) : null;
      if (doBanco) avisos.unshift(doBanco.nota);
      // A session that exists: only what was said on the gateway since the last reply from here.
      const doOutro = doBanco ? null : visto.nota('claude', id, segredos());
      if (doOutro) avisos.unshift(doOutro);
      const pedidoAoClaude = avisos.length ? `${avisos.join('\n')}\n\n${texto}` : texto;
      // The previous turn of this conversation already closed (Stop, dashboard restarted): its helpers the hook still counts do not exist.
      esquecerAjudantes(raiz, id);
      let r, recomecou = false, retomou = Boolean(doBanco), semResposta = [];
      const rodarCom = (primeira, pedido, troca = {}) => rodar({ bin, binArgs, cwd: p.cwd, texto: pedido, sessao: id, primeira, settings, livre, esforco: esforco ?? undefined, leitura: false, mcpConfig, sistema, ajudantes, ...(travado && { ferramentas: `${TOOLS_LEITURA}${ajudantes ? ',Agent' : ''}` }), ...(!ehProspeccao && !travado && (semShell || (restrito && !caixa)) && { ferramentas: toolsDoChat({ semShell: true, leitura: false, ajudantes }) }), ...(ehProspeccao && { ferramentas: `${toolsDaProspeccao({ webNativa: !provedor })}${ajudantes ? ',Agent' : ''}` }), extraDirs: [pastaPropria, ...(caixa ? [tmpDaCaixa] : []), ...pastasLidas], pluginDirs: tarefas ? [] : [PASTA_SUPERPOWERS], ...(versao && { modelo: versao }), provedor, parciais: true, sinal: parar.signal, aoEvento, ...((envConta || envDaCaixa) && { env: { ...envConta, ...envDaCaixa } }),
        ...(ouvirNoMeio && { entradaAberta: true, aoControle: lerNoMeio, aoLida: leu }),
        ...(typeof aoProcesso === 'function' && { aoProcesso }),
        // The session exists from the first event with session_id: cancelling or dropping after that cannot repeat --session-id.
        aoSessao: () => ciclo.iniciou(id), ...troca }).then(gasto.contar, (e) => { gasto.contar(e); throw e; });
      // Midway message read and unanswered (semRespostaNoMeio): one more turn on the same session, only to answer it. Its
      // steps go into the live block; the text does not (the partial would take the place of the final reply on screen): it returns in
      // `respostaAoMeio` and enters the conversation right after the final one (turn-switch.mjs, conversation.js concluir). Failing here does not
      // bring down the turn's reply.
      let respostaAoMeio = null;
      const responderOMeio = async () => {
        if (!r || r.erro || parar.signal.aborted) return null;
        const caladas = meio.caladas();
        if (!caladas.length) return null;
        try {
          const so = (e) => { if (e?.tipo === 'pensamento' || e?.tipo === 'passo') gravarEvento(e); };
          const r2 = await rodarCom(false, RESPONDA_O_MEIO(caladas.map((m) => m.texto.trim())), { aoEvento: so, entradaAberta: false, aoControle: undefined, aoLida: undefined });
          if (r2?.erro) { console.error(`Painel: o turno que respondia à mensagem do meio falhou: ${String(r2.erro).slice(0, 200)}`); return null; }
          const texto = resumoDoTurno(r2.textos?.length ? r2.textos : [r2.texto]).resposta.trim();
          return texto ? { texto: mascarar(texto, segredos()), ids: caladas.map((m) => m.id) } : null;
        } catch (e) {
          if (!e?.cancelado) console.error(`Painel: o turno que respondia à mensagem do meio falhou: ${e?.message ?? e}`);
          return null;
        }
      };
      try {
        try { r = await rodarCom(p.primeira, pedidoAoClaude); } finally { entrada.controle = null; }
        if (!p.primeira && SEM_CONVERSA.test(r?.erro ?? '')) {
          recomecou = true;
          console.error(`Painel: o Claude Code não achou a sessão da conversa ${id} no --resume; ${ondeEstaASessao({ configDir: pastaDeConfig(envConta), cwd: p.cwd, sessao: id })}.`);
          // The process that did not open read nothing: what it had received goes again to the one that restarts.
          for (const m of entrada.meio) if (!m.lida && m.entregue) { m.entregue = false; entrada.espera.push(m); }
          // The new session starts with the last messages of the conversation, read from the database; without them (database down, conversation without
          // stored messages), with the previous note.
          const h = await lerNotaDoHistorico(historico, { pessoa, conversa: id, atual: doDono, segredos: segredos() });
          retomou = Boolean(h);
          try { r = await rodarCom(true, `${[h?.nota ?? NOTA_RECOMECO, ...(nota && !avisos.includes(nota) ? [nota] : []), ...(h ? avisos.filter((a) => a !== doOutro) : avisos)].join('\n')}\n\n${texto}`); } finally { entrada.controle = null; }
          // If claude did not write the session even now, the next --resume fails again: the log says where it should be.
          if (!r?.erro) console.error(`Painel: depois do recomeço da conversa ${id}, ${ondeEstaASessao({ configDir: pastaDeConfig(envConta), cwd: p.cwd, sessao: id })}.`);
        }
        // It answered the midway message and the turn ended there (no tool after the reading): one more turn on the same
        // session, still listening, to continue the work (CONTINUE_O_TRABALHO, midturn.mjs). Its reply to the message
        // becomes text between steps, visible right after it; the new turn is the continuation of the same block. Only NADA_A_FAZER, or
        // failure: the previous reply counts.
        const continuadas = new Set();
        for (let k = 0; k < MAX_CONTINUACOES && r && !r.erro && !parar.signal.aborted; k++) {
          const ids = paraContinuar(cortesValidos(), continuadas);
          if (!ids.length) break;
          for (const x of ids) continuadas.add(x);
          const dita = separarResumo(r.falas?.at(-1) ?? resumoDoTurno(r.textos?.length ? r.textos : [r.texto]).resposta).resposta.trim();
          if (dita) aoEvento({ tipo: 'texto', texto: dita });
          const anterior = r;
          try { r = await rodarCom(false, CONTINUE_O_TRABALHO); } finally { entrada.controle = null; }
          const seguiu = r?.erro ? '' : resumoDoTurno(r.textos?.length ? r.textos : [r.texto]).resposta;
          if (r?.erro) console.error(`Painel: a continuação depois da mensagem do meio falhou: ${String(r.erro).slice(0, 200)}`);
          if (r?.erro || soNadaAFazer(seguiu)) { r = anterior; break; }
        }
        entrada.ouvindo = false;
        // The process died on the turn a midway message opened, before its `result` (execution.mjs semResposta): it was not
        // answered and returns as unread (naoLidas), never as read in a reply that does not speak of it.
        semResposta = entrada.meio.filter((m) => m.lida && (r?.semResposta ?? []).includes(m.id));
        if (semResposta.length) { for (const m of semResposta) m.lida = false; entrada.mudouMeio(); }
        respostaAoMeio = await responderOMeio();
      } catch (e) {
        entrada.ouvindo = false;
        await soltarExecucao('interrompida');
        // Stopped by the button: not an error. What was already changed becomes a commit on the conversation branch and the reply says so;
        // the question and steps stay in the conversation (before they vanished, and the text went back to the field).
        if (e?.cancelado) {
          ciclo.parou(id);
          const g = await ciclo.guardar({ conversa: id });
          if (entrada.perdeu) return comMeio({ mensagem: fraseEm(idiomaDaPessoa(raiz, pessoa), g.guardou ? `_Os projetos deste agente mudaram, então parei aqui. O que já estava feito ficou salvo num commit na branch \`${g.branch}\`._` : '_Os projetos deste agente mudaram, então parei aqui._'), parado: true, custo: null, modelo, ...(conta && { conta }), ...(p.branch && { branch: p.branch }) });
          const nota = g.guardou
            ? `_Parado a pedido. O que já estava feito ficou salvo num commit na branch \`${g.branch}\`; a próxima mensagem continua dali e junta tudo._`
            : g.erro ? `_Parado a pedido. Não consegui salvar o que já estava feito (${g.erro}); os arquivos seguem na worktree ${p.cwd}._`
            : '_Parado a pedido._';
          return comMeio({ mensagem: nota, parado: true, custo: null, modelo, ...(conta && { conta }), ...(p.branch && { branch: p.branch }) });
        }
        console.error(`Painel: o Claude Code falhou: ${e?.message ?? e}`);
        if (e?.limite) {
          guardarUso(e.janelas);
          throw erro(429, fraseDaConta(e.limite));
        }
        const f = await falhaDoClaude(e, { lancou: true, deepseek, conta, modelo, dica: () => login.dica });
        turno.porque(f, e?.message);
        throw doProduto(502, f.frase);
      }
      entrada.fase = 'fechando';
      // Stop with the turn closing cuts the brain gate (lint and tests, minutes); push and PR finish (ciclo.fechar).
      entrada.pararFecho = new AbortController();
      await soltarExecucao(r.erro ? 'interrompida' : 'pronta');
      ciclo.iniciou(id);
      if (r.erro) {
        if (r.limite) {
          guardarUso(r.janelas);
          throw erro(429, fraseDaConta(r.limite));
        }
        const f = await falhaDoClaude(r, { lancou: false, deepseek, conta, modelo });
        turno.porque(f, r.erro);
        throw doProduto(f.tipo === 'outro' || f.tipo === 'modelo' ? 502 : 503, f.frase);
      }
      guardarUso(r.janelas);
      // The last line "Commit: ..." is the summary for the commit message; it does not go to the owner.
      const { resposta, resumo } = resumoDoTurno(r.textos?.length ? r.textos : [r.texto]);
      const f = await ciclo.fechar({ conversa: id, resumo, sinal: entrada.pararFecho.signal });
      if (f.parado) {
        ciclo.parou(id);
        const nota = `_Parado a pedido nos testes do brain. O que já estava feito ficou salvo num commit na branch \`${f.branch ?? p.branch}\`; nada foi juntado na main. A próxima mensagem continua dali._`;
        return comMeio({ mensagem: mascarar(`${resposta ? `${resposta}\n\n` : ''}${nota}`, segredos()), parado: true, custo: null, modelo, uso: r.uso, ...(conta && { conta }), ...(p.branch && { branch: p.branch }) });
      }
      // A message arriving with the turn closing opens another turn on the same process: each answers, and the speeches go together.
      // The speech of a turn closing when the midway message arrived already stays in the block before it (turn-parts.mjs): not repeated.
      const ditas = new Set(cortesValidos().filter((i) => i.tipo === 'lida' && i.parcial.trim()).map((i) => separarResumo(i.parcial).resposta.trim()));
      const falas = (r.falas ?? []).map((t) => separarResumo(t).resposta).filter((t) => t.trim() && !ditas.has(t.trim()));
      // A turn cut without `result` (semResposta): its speech was left half done and does not go in; those of the closed turns count.
      let mensagem = (falas.length > 1 || (semResposta.length && falas.length) ? falas.join('\n\n') : resposta) || '(sem texto)';
      // Prospecting: a proposal is only approved on the card; an "approve" option in the speech leaves and a line points to the card.
      if (ehProspeccao) mensagem = semAprovacaoNaFala(mensagem).texto;
      if (retomou) mensagem = `${AVISO_RETOMOU}\n\n${mensagem}`;
      else if (recomecou) mensagem = `_O Claude não achou a conversa anterior; comecei uma nova, sem o histórico dela._\n\n${mensagem}`;
      // The dashboard notes at the end of the reply come out in the person's language.
      const lingua = idiomaDaPessoa(raiz, pessoa), notaNossa = (texto) => { mensagem += `\n\n${fraseEm(lingua, texto)}`; }, notaPronta = (texto) => { mensagem += `\n\n_${texto}_`; };
      if (semResposta.length) notaNossa(`_O Claude parou antes de responder ${semResposta.length === 1 ? 'à sua última mensagem; ela não entrou' : `às suas ${semResposta.length} últimas mensagens; elas não entraram`} nesta resposta._`);
      if (semNavegador) notaNossa(`_O navegador ${semNavegador} não respondeu; esta mensagem rodou sem navegador._`);
      if (avisoPR) notaPronta(motivoEm(lingua, avisoPR));
      if (semPull) notaNossa(`_Não consegui atualizar o repo só leitura (${semPull}): li o que já estava no disco._`);
      if (f.foraDoCommit?.length) notaNossa(`_Imagens novas ficaram fora do commit (navegador ligado): ${f.foraDoCommit.slice(0, 5).join(', ')}${f.foraDoCommit.length > 5 ? (lingua === 'en' ? ` and ${f.foraDoCommit.length - 5} more` : ` e mais ${f.foraDoCommit.length - 5}`) : ''}. Estão na worktree ${p.cwd}; peça para commitar se forem de propósito._`);
      if (f.recusados?.length) notaNossa(`_Ficou fora do commit o que este agente não pode gravar: ${f.recusados.slice(0, 5).join(', ')}${f.recusados.length > 5 ? (lingua === 'en' ? ` and ${f.recusados.length - 5} more` : ` e mais ${f.recusados.length - 5}`) : ''}._`);
      if (f.mudou) {
        // Worked on the brain: nothing to say. The technical line is for whoever turned on technical details in Settings.
        let tecnico = false;
        try { tecnico = preferenciasDe(raiz, pessoa).tecnico; } catch { /* without profile: the factory one applies, off */ }
        if (f.juntou && tecnico) notaNossa(f.deploy ? `_Juntado em \`${f.em}\`: lint e testes passaram. Sobe na VPS em até 1 min._` : `_Juntado em \`${f.em}\`: lint e testes passaram._`);
        if (f.main) notaNossa(`_Enviado para \`${f.main}\` (${f.commit})._`);
        if (f.aviso) notaPronta(motivoEm(lingua, f.aviso));
        if (f.pr) notaNossa(`_PR rascunho: ${f.pr}_`);
        // Only the reason, in one line: the lint or test report is not an answer to what the owner asked and stays in the dashboard log.
        if (f.erro) notaPronta(motivoEm(lingua, f.erro));
        if (f.tecnico && tecnico) notaPronta(motivoEm(lingua, f.tecnico));
        if (f.detalhe) console.error(`Painel: a conversa ${id} não entrou no brain: ${mascarar(f.detalhe, segredos())}`);
      }
      // The final reply also goes through the mask: neither the database, the reply nor the push carry a secret.
      mensagem = mascarar(mensagem, segredos());
      return comMeio({ mensagem, custo: null, modelo, uso: r.uso, ...(conta && { conta }), ...(p.branch && { branch: p.branch }), ...(respostaAoMeio && { respostaAoMeio }) });
    } catch (e) {
      falhas.anotar(pessoa, id, e?.message ?? String(e));
      if (trabalhou) visto.leu('claude', id);
      throw e;
    } finally {
      if (tmpDaCaixa) try { rmSync(tmpDaCaixa, { recursive: true, force: true }); } catch { /* stays in the temporary */ }
      if (pastaDoRestrito) try { tirarLinksParaFora(pastaDoRestrito); } catch (e) { console.error(`Painel: não conferi os links da pasta do agente: ${e?.message ?? e}`); }
      doTurno?.fechar(); entrada.ouvindo = false; passo({ tipo: 'fim' }); soltarTrava(trava, entrada); soltarVaga(); await soltarExecucao('interrompida').catch(() => {}); await gasto.gravar(); }
  }

  // The owner's message with the Claude Code turn in progress in this conversation: goes to the process stdin and enters at the next pause between
  // steps, without stopping the work. `agora` ("Run now", Esc): cuts the step in progress and the message opens the next turn. Without
  // a listening turn (none, closing, summary, routine, dead process), returns `{ entregue: false }` and the dashboard sends it as the
  // next turn. With the process still opening, it waits and enters when it opens. Does not take the lock: it belongs to the turn in progress.
  function mensagemNoMeio({ conversa, pessoa, texto, anexos, agora: jaNaHora = false }) {
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    const id = conversa.toLowerCase();
    if (naEtapa(id) || ciclo.estadoDe(id)?.card != null) throw erro(409, DO_CARD);
    const conferida = conferirMensagem({ texto, anexos, pessoa });
    const t = ocupados.get(`${pessoa}:${id}`);
    if (!t?.ouvindo || t.fase !== 'rodando' || t.parar.signal.aborted) return { entregue: false };
    const m = {
      id: randomUUID(), texto: semFormatoDoPainel(conferida.texto), anexos: conferida.arquivos.map((a) => a.nome), quando: agora(), entregue: false, lida: false,
      pedido: `${conferida.arquivos.length ? `${notaDeAnexosDoClaude(anexosDaEntrada(pessoa, t.agente, conferida.arquivos))}\n\n` : ''}${conferida.texto}\n\n${OUVIU_NO_MEIO}`,
    };
    if (!t.controle) { t.espera.push(m); t.meio.push(m); t.mudouMeio?.(); return { entregue: true, id: m.id }; }
    // No await between interrupting and sending: the cut turn already has the message that opens the next one.
    if (jaNaHora) t.controle.interromper();
    if (t.controle.enviar(m.pedido, m.id) !== true) return { entregue: false };
    m.entregue = true;
    t.meio.push(m);
    t.mudouMeio?.();
    return { entregue: true, id: m.id };
  }

  // "Run now" (or Esc) with messages already delivered and not yet read: cuts the step in progress for Claude to read them now.
  function naFrente({ conversa, pessoa }) {
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    const t = ocupados.get(`${pessoa}:${conversa.toLowerCase()}`);
    if (!t?.ouvindo || !t.controle || t.fase !== 'rodando' || !t.meio.some((m) => m.entregue && !m.lida)) return { entregue: false };
    t.controle.interromper();
    return { entregue: t.controle.enviar(PAROU_PARA_OUVIR) === true };
  }

  // "Summarize and continue in a new conversation" on a Claude Code conversation: the same request as the gateway (PEDIDO_DE_RESUMO), on the
  // conversation session (--resume, in its worktree and on the same account), without any tool or MCP. Shares the lock with sending. The text
  // returns for the dashboard to open the new conversation, which has another id and so starts another session; nothing is written here.
  const resumir = async (pedido) => (refuseChat(raiz, pedido?.agente), comTurno({ pessoa: pedido?.pessoa, agente: pedido?.agente, modelo: pedido?.modelo ?? CLAUDE_CODE.ref, sessao: String(pedido?.conversa).toLowerCase(), conversa: pedido?.conversa, canal: 'sistema' }, (turno) => rodarResumo(pedido, turno)));
  async function rodarResumo({ conversa, pessoa, conta = 'pessoal', modelo = CLAUDE_CODE.ref, sinal } = {}, turno) {
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    if (!ehClaudeCode(modelo)) throw erro(400, 'Modelo indisponível para o Claude.');
    const motor = motorDoTurno({ modelo, conta });
    if (motor.semChave) throw erro(503, SEM_CHAVE_DO_DEEPSEEK);
    const { deepseek, versao, fraseDaConta } = motor;
    conta = motor.conta;
    if (!deepseek && !contas(raiz).contas.some((c) => c.nome === conta)) throw erro(400, 'Conta do Claude desconhecida.');
    const id = conversa.toLowerCase(), trava = `${pessoa}:${id}`;
    if (ocupados.has(trava)) throw busyChat(OCUPADA);
    const salvo = ciclo.estadoDe(id);
    if (naEtapa(id) || salvo?.card != null) throw erro(409, DO_CARD);
    if (!salvo?.iniciada || typeof salvo.cwd !== 'string' || !existsSync(salvo.cwd)) throw erro(409, 'Esta conversa ainda não tem o que resumir.');
    const login = deepseek ? { estado: 'logado', dica: '' } : await estado({ forcar: true, conta });
    if (login.estado !== 'logado') throw erro(503, login.estado === 'ausente' ? login.dica : fraseDoLogin(conta, login.dica, login.nunca));
    if (ocupados.has(trava)) throw busyChat(OCUPADA);
    const { envConta, provedor } = motor.preparar();
    const soltarVaga = vagas.tentar();
    if (!soltarVaga) throw erro(503, SEM_VAGA_DO_CLAUDE);
    const parar = new AbortController();
    if (sinal) { if (sinal.aborted) parar.abort(); else sinal.addEventListener('abort', () => parar.abort(), { once: true }); }
    const doResumo = { dono: pessoa, conversa: id, texto: '', resumo: true, desde: agora(), parar, fase: 'rodando', conta, esforco: null, modelo, agente: null };
    ocupados.set(trava, doResumo);
    turno.abrir(doResumo.desde);
    let r;
    const gasto = gastoDoTurno({ pessoa, conversa: id, modelo, turno });
    try {
      r = await rodar({ bin, binArgs, cwd: salvo.cwd, texto: PEDIDO_DE_RESUMO, sessao: id, primeira: false, settings: configuracaoRestrita([]), ferramentas: '', livre: false, leitura: true, mcpConfig: null, sistema: null, ...(versao && { modelo: versao }), provedor, sinal: parar.signal, ...(envConta && { env: envConta }) });
    } catch (e) {
      if (e?.cancelado || parar.signal.aborted) throw erro(499, 'Pedido cancelado.');
      if (e?.limite) throw erro(429, fraseDaConta(e.limite));
      console.error(`Painel: o resumo do Claude Code falhou: ${e?.message ?? e}`);
      turno.porque({ tipo: 'outro', frase: null }, e?.message);
      throw erro(502, 'O agente não conseguiu resumir. Tente de novo.');
    } finally { soltarTrava(trava, doResumo); soltarVaga(); gasto.contar(r); await gasto.gravar(); }
    if (r?.erro) {
      if (r.limite) throw erro(429, fraseDaConta(r.limite));
      if (SEM_CONVERSA.test(r.erro)) throw erro(409, 'O Claude não achou a sessão desta conversa. Resuma à mão ou continue nela.');
      turno.porque({ tipo: 'outro', frase: null }, r.erro);
      throw erro(502, 'O agente não conseguiu resumir. Tente de novo.');
    }
    const texto = typeof r?.texto === 'string' && r.texto.trim() ? r.texto : (r?.textos ?? []).filter((t) => typeof t === 'string').join('\n\n');
    if (!texto.trim()) throw erro(502, 'O agente não conseguiu resumir. Tente de novo.');
    return { resumo: resumoDaResposta(mascarar(texto, segredos())), custo: null, modelo, uso: r.uso ?? null, ...(conta && { conta }) };
  }

  // Pipeline stage (Developer): the same preparation as `enviar` (account, card worktree, browser, instructions and the agent's
  // Composio), with stdin open and without --restricted (decision 7: the only exception to the common conversation mode). Without `ocupados`
  // or the 503: the card's turn belongs to the orchestrator (ops/pipeline/pipeline.mjs), which also holds the deploy with `durante`.
  // `navegador: { saida, perfil }` (in qa and dev, when the pipeline asks): the stage's own Chromium (configMcpDoQa), without the
  // `navegador` account or the shared Chromium; the profile vanishes at the end, the screenshots stay. The qa stage never uses the shared one.
  // `pluginDirs`: the plugin with the skills only the engine has (ops/pipeline/engine-skills.mjs), besides superpowers; only counts
  // inside estado/esteira/.
  // Review and Security only read (TOOLS_CONFERENCIA and configuracaoDaConferencia): no terminal, no file writing, no browser,
  // connections or the `aprender` tool. The report is the last speech, which the pipeline writes.
  // Chat card (`exigePlano: true`): until the owner approves the plan, no stage has terminal, network, connection or browser, and writes only in the
  // card folder (configuracaoDoPlano). Its request may have come from a text the chat read, and a routine creates it with nobody watching.
  // The stage request names the skills it uses, so the list of all of them goes with one line each: it is repeated in every call of the card.
  // Any skill still opens, with its whole text.
  const shortSkillList = (settings) => ({ ...settings, skillListingMaxDescChars: 100 });
  const rodarEtapa = async (pedido) => comTurno({ pessoa: pedido.card.pessoa, agente: pedido.card.agente, modelo: pedido.card.modelo ?? CLAUDE_CODE.ref, sessao: String(pedido.card.conversa).toLowerCase(), conversa: pedido.card.conversa, canal: 'fabrica', card: pedido.card.numero, etapa: pedido.etapa }, (turno) => rodarEtapaDoCard(pedido, turno));
  async function rodarEtapaDoCard({ card, etapa, texto, sessao, primeira, extraDirs = [], pluginDirs = [], aoPergunta, aoControle, aoEvento = null, aoProcesso, sinal, navegador = null, alone = false }, turno) {
    const id = String(card.conversa).toLowerCase();
    turno.abrir();
    // A card without repo waits for the owner's answer (the stage does not even start); a crooked slug never reaches gh or git.
    if (!repoValido(card.repo)) throw new Error('O card não tem um repo válido: escolha o repo antes de rodar a etapa.');
    // Card on DeepSeek: the OpenCode key and folder, as in `enviar`, without account or subscription limit. Without the
    // key the stage fails (the card locks with the sentence) before touching anything: never falls to the Claude account.
    const motor = motorDoTurno({ modelo: card.modelo, conta: card.conta ?? 'pessoal' });
    if (motor.semChave) { turno.porque({ tipo: 'chave', frase: SEM_CHAVE_DO_DEEPSEEK }); throw new Error(SEM_CHAVE_DO_DEEPSEEK); }
    const { deepseek, conta, versao, guardarUso } = motor;
    const { envConta, provedor } = motor.preparar();
    // The brain card follows the cycle's brain flow (repo null), without cloning the brain into reposDir; the slug goes apart, for
    // the card push to check the brain remote against it. The others: folder per owner (pastaDoRepo) and checked clone.
    let repo = null;
    const cliente = lerCliente(raiz);
    const soLeitura = listaSoLeitura(cliente.repos?.soLeitura);
    if (!ehOBrain(card.repo)) {
      const nome = pastaDoRepo(card.repo, { donos: cliente.esteira.donosMain, soLeitura });
      const repoTravado = Boolean(slugSoLeitura(card.repo, soLeitura));
      repo = { nome, repoTravado, slug: card.repo };
    }
    const p = await umPreparoPorVez(card.repo.toLowerCase(), async () => {
      if (repo) await clonar({ nome: repo.nome, repo: card.repo, reposDir, executar, repoTravado: repo.repoTravado, card: true, soLeitura });
      return ciclo.preparar({ conversa: id, repo, titulo: card.titulo ?? '', card: card.numero, ...(etapa !== 'resposta' && { etapa }), ...(repo === null && { slug: card.repo }) });
    });
    const agente = card.agente;
    const proprio = (etapa === 'qa' || etapa === 'dev') && navegador?.saida && navegador?.perfil ? navegador : null;
    // The profile is deleted at the end: only counts inside the root's estado/esteira/, never any path.
    if (proprio && ![proprio.saida, proprio.perfil].every((p) => dentroDe(pastaEsteira(raiz), p))) throw new Error('Pastas do navegador da etapa fora de estado/esteira.');
    // Browser: the stage's own (qa and dev), or the conversation's (without notice when offline); qa never uses the shared one.
    // "Learns with you" (owner's decision of 19 Dec 2026): with the key on in the agent, the person's notes and the `aprender`
    // tool go to every stage, as in chat. Off (the default of those that already existed), the stage stays as it was.
    // QA receives no account (only the test browser): the connections go into the other stages. The stage's Composio goes
    // in search mode, as in chat: the same actions, without the 852 names that went in every call of a card (25 Dec 2026).
    const soConfere = DA_REVISAO.includes(etapa), semPlano = card.exigePlano === true && !soConfere, pastaDoCard = semPlano ? pastaDeTrabalho(raiz, card.numero) : null;
    const extras = await extrasDaEntrada({ pessoa: card.pessoa, agente, id, perfil: {
      navegador: semPlano ? 'nenhum' : proprio ?? (etapa !== 'qa' && !soConfere ? 'conversa' : 'nenhum'), prospeccaoDoDono: false, memoriaSoComAprende: true,
      orientacao: null, rotina: false, conexoes: etapa !== 'qa' && !soConfere && !semPlano, composioPorBusca: true, doAgente: null,
    } });
    const sistema = semPlano ? [extras.sistema, SEM_PLANO_AINDA(pastaDoCard)].filter(Boolean).join('\n\n') : extras.sistema, mcpConfig = soConfere || semPlano ? null : extras.mcpConfig;
    const ajudantes = { script: HOOK_AJUDANTES, pasta: pastaDosAjudantes(raiz), limite: LIMITE_DE_AJUDANTES_DO_CARD };
    // Heavy turn: the hook asks through a folder of this session only, and `atende` answers it while the process lives.
    const daVez = vez && COM_VEZ.includes(etapa) && !semPlano ? { script: HOOK_DA_VEZ, pasta: pastaDaVez(raiz, sessao) } : null;
    let atende = null;
    // The stage's own Chromium is clean, without anyone's login: never asks. The conversation's follows the chat rule.
    const settings = shortSkillList(semPlano ? configuracaoDoPlano({ ajudantes, node: process.execPath, hook: HOOK_SO_NA_PASTA, pasta: pastaDoCard, raiz })
      : soConfere ? configuracaoDaConferencia({ ajudantes: alone ? null : ajudantes, node: process.execPath })
        // In the chat card, anexos/ is the owner's at every stage: only the engine writes there.
        : soLeituraEm(settingsDaEntrada({ p, soLeitura, pessoa: card.pessoa, agente, id, extras, ajudantes, vez: daVez, vigiaNavegador: !proprio }), card.exigePlano != null ? [join(pastaDeTrabalho(raiz, card.numero), PASTA_DOS_ANEXOS)] : []));
    const { passo, aoEvento: aoEventoDoTurno } = passosDoTurno(id, { etapa: true, daEsteira: aoEvento, turno });
    // The message the owner writes on the card with the stage running (pipeline.mjs, mandar: `enviar(texto, id, doDono)`) follows the
    // chat rule (midturn.mjs): the reading echo writes the `lida` step (the screen closes there the block of what it did and puts the message
    // below), the short thought before the next tool becomes the reply (a `texto`, which the pipeline writes as the speech that
    // answers), the silent one gets the reminder and, at the end, the short turn (respostaAoMeio).
    const doMeio = [];
    let controleVivo = null;
    const meio = criarMeioDoTurno({ mensagens: () => doMeio, controle: () => controleVivo, pode: () => !sinal?.aborted });
    const aoControleDaEtapa = (c) => {
      controleVivo = c;
      aoControle?.({
        enviar: (t, idm = null, doDono = null) => {
          const ok = c.enviar(t, idm);
          if (ok === true && typeof idm === 'string' && !doMeio.some((m) => m.id === idm)) doMeio.push({ id: idm, texto: String(doDono ?? t), lida: false });
          return ok;
        },
        // The command cut in the middle runs no hook to return the turn.
        interromper: () => { const r = c.interromper(); atende?.interrompeu(); return r; },
      });
    };
    const aoLida = (idm) => { if (meio.leu(idm)) passo({ tipo: 'lida', id: idm }); };
    // The reviewer's report does not appear live as speech (the screen shows it in its block). With both sides running, only the one that
    // started first writes the live text: it has only one place on screen.
    const paraATela = (e) => {
      if (!soConfere || (e.tipo !== 'parcial' && e.tipo !== 'texto')) return e;
      if (e.tipo === 'parcial' && [...etapas].find((t) => t.conversa === id) !== registro) return null;
      const t = semRelatorio(e.texto);
      return t === e.texto ? e : t || e.tipo === 'parcial' ? { ...e, texto: t } : null;
    };
    const aoEventoComMeio = (e) => { const antes = meio.evento(e); if (antes) aoEventoDoTurno(antes); const visto = paraATela(e); if (visto) aoEventoDoTurno(visto); };
    // With the other side of the review already running, the screen stays in the same block: one start and one end only.
    if (!naEtapa(id)) passo({ tipo: 'inicio' });
    passo({ tipo: 'etapa', etapa });
    // Model and effort come from the database and go to argv: only what the list knows passes. Claude Code runs without --model (as in
    // chat) and DeepSeek with the provider model; only the version chosen in the request (claude-code:haiku) and the loose
    // alias (old card, and modeloDaEtapa's `sonnet`) go in --model.
    const modeloClaude = versao ?? (aliasAntigo(card.modelo) ? card.modelo : null);
    const esforco = CLAUDE_CODE.esforcos.includes(card.esforco) ? card.esforco : null;
    const registro = { dono: card.pessoa, conversa: id, texto, desde: agora(), conta, modelo: deepseek || versao ? card.modelo : CLAUDE_CODE.ref, modeloClaude, esforco, agente: agente && agente !== REVY ? agente : null, card: card.numero, etapa };
    etapas.add(registro);
    // Expired login, refused key or model down (definitive 4xx): the card reason carries the same sentence as chat, in place of
    // the raw CLI text. The rest (silence, time, limit, cancellation, vanished session and any other error) stays as it was,
    // under the card model name. Failing to read swaps nothing.
    const fraseDaFalha = async (falha, lancou) => {
      const cru = (lancou ? falha?.message : falha?.erro) ?? '';
      if (SEM_CONVERSA_NA_ESTEIRA.test(cru)) turno.esquecer(); // the pipeline restarts in a new session: there was no reply yet
      if (falha?.cancelado || falha?.limite || SEM_CONVERSA_NA_ESTEIRA.test(cru)) return null;
      try {
        const f = await falhaDoClaude(falha, { lancou, deepseek, conta, modelo: card.modelo, dica: async () => (await estado({ forcar: true, conta })).dica });
        turno.porque(f, cru);
        // `semLogin`: the pipeline holds the other cards of this account. DeepSeek uses no account.
        if (f.tipo === 'login' && !deepseek) falha.semLogin = true;
        if (f.tipo !== 'outro') return f.frase;
        // The rest goes on with the CLI text, but under the card model name: the pipeline only puts "Claude ended with error:" in
        // front of what comes without `fraseDoPainel`, and a card on DeepSeek or Ember is not Claude.
        return lancou || !deepseek ? null : `O ${nomeDoModelo(card.modelo, env)} terminou com erro: ${falha?.erro ?? ''}`;
      } catch { return null; }
    };
    // One stage process at a time: the previous one on this session (stopped, at the limit, or the dashboard that restarted) already closed, and the
    // helpers the hook still counts for it do not exist.
    esquecerAjudantes(raiz, sessao);
    const devolverAVez = () => atende?.fechar();
    // The stage's own temporary folder, for claude, what it runs and its browser. The same name when the session comes back: the conversation cites it.
    const temporaria = criarTemporaria({ chave: String(sessao).slice(0, 6) }), envDaTemporaria = temporaria.pasta ? { ...temporaria.env, CLAUDE_CODE_TMPDIR: temporaria.pasta } : {};
    try {
      if (daVez) atende = atenderVez({ vez, numero: card.numero, pasta: daVez.pasta });
      const envDaEtapa = { ...envConta, ...envDaTemporaria, ...(daVez && { BASH_DEFAULT_TIMEOUT_MS: String(COMANDO_MAX_MS) }) };
      // Live text (`parciais`), as in chat: only goes to the steps of the card conversation (passosDoTurno), never to the pipeline.
      const rodando = rodar({ bin, binArgs, cwd: p.cwd, texto, sessao, primeira, settings, esteira: true, livre: !semPlano, leitura: false, mcpConfig, sistema, pluginDirs: [PASTA_SUPERPOWERS, ...pluginDirs.filter((d) => dentroDe(pastaEsteira(raiz), d))], extraDirs, modelo: modeloClaude, provedor, esforco: esforco ?? undefined, parciais: true, sinal,
        ...(semPlano && { ferramentas: TOOLS_DO_PLANO, soNaPasta: pastaDoCard }),
        // The reply to a stopped card only reads: does not edit, does not run commands, does not call a helper.
        ...(etapa === 'resposta' && { ferramentas: TOOLS_LEITURA }), ...(soConfere && { ferramentas: alone ? TOOLS_ALONE : TOOLS_CONFERENCIA }),
        aoEvento: aoEventoComMeio, aoPergunta, aoControle: aoControleDaEtapa, aoLida, ...(aoProcesso && { aoProcesso }), ...(Object.keys(envDaEtapa).length && { env: envDaEtapa }),
        ...(daVez && { esperando: () => Boolean(vez.situacao(card.numero)?.espera) }),
        aoSessao: () => ciclo.iniciou(id) });
      // On Stop the turn goes back right after the kill (`rodar` listens first), without waiting for the process to close: a hook still alive
      // would put the card back in the queue. Then at every other end, before the reply turn, which only reads.
      sinal?.addEventListener('abort', devolverAVez, { once: true });
      let r;
      try { r = await rodando; } finally { sinal?.removeEventListener('abort', devolverAVez); devolverAVez(); }
      ciclo.iniciou(id);
      turno.gastou(r);
      guardarUso(r?.janelas);
      controleVivo = null;
      // A message read and still unanswered at the end of the process (no text, no short thought, not even after the reminder): one more
      // turn on the same session, read only, to answer it. The reply goes to the pipeline as `texto` with `respostaAoMeio` and
      // the ids, and enters the card conversation right after the final speech. Failing here does not bring down the stage.
      const caladas = !r?.erro && !sinal?.aborted ? meio.caladas() : [];
      if (caladas.length) {
        try {
          const so = (e) => { if (e?.tipo === 'pensamento' || e?.tipo === 'passo') passo(e); };
          const r2 = await rodar({ bin, binArgs, cwd: p.cwd, texto: RESPONDA_O_MEIO(caladas.map((m) => m.texto.trim())), sessao, primeira: false, settings, esteira: true, livre: !semPlano, leitura: false, mcpConfig, sistema, pluginDirs: [PASTA_SUPERPOWERS], extraDirs, modelo: modeloClaude, provedor, esforco: esforco ?? undefined, sinal, ferramentas: TOOLS_LEITURA, ...(semPlano && { soNaPasta: pastaDoCard }), aoEvento: so, env: { ...envConta, ...envDaTemporaria } });
          turno.gastou(r2);
          guardarUso(r2?.janelas);
          const resposta = r2?.erro ? '' : resumoDoTurno(r2?.textos?.length ? r2.textos : [r2?.texto ?? '']).resposta.trim();
          if (resposta) aoEvento?.({ tipo: 'texto', texto: resposta, respostaAoMeio: true, ids: caladas.map((m) => m.id) });
          else if (r2?.erro) console.error(`Painel: o turno que respondia à mensagem do meio do card falhou: ${String(r2.erro).slice(0, 200)}`);
        } catch (e) {
          if (!e?.cancelado) console.error(`Painel: o turno que respondia à mensagem do meio do card falhou: ${e?.message ?? e}`);
        }
      }
      // `fraseDoPainel`: the pipeline uses `erro` as the card reason, without "Claude ended with error:" in front.
      const frase = r?.erro ? await fraseDaFalha(r, false) : null;
      if (frase) r = { ...r, erro: frase, fraseDoPainel: true };
      return r;
    } catch (e) {
      turno.gastou(e);
      if (e?.limite) guardarUso(e.janelas);
      const frase = e instanceof Error ? await fraseDaFalha(e, true) : null;
      if (frase) e.message = frase;
      throw e;
    } finally {
      devolverAVez();
      etapas.delete(registro);
      if (!naEtapa(id)) passo({ tipo: 'fim' });
      // `rodar` only returns with the stage scope stopped: Chromium has already exited and the profile can vanish.
      if (proprio) await rm(proprio.perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => { /* the recovery deletes whatever is left */ });
      await temporaria.apagar();
    }
  }

  // Event routine (Task 2.5): a routine's `claude`, with nobody watching, with the server's `gh` token. The token goes
  // only to the child `env`: never to argv, log, error or result (both go through the mask with it). Without conversation
  // steps, a new session per run, never free or pipeline: --restricted, --strict-mcp-config without MCP, dontAsk and
  // --tools TOOLS_ROTINA (execution.mjs). Read/Glob/Grep are tied to cwd and extraDirs by --restricted; Bash, to the routine
  // hook in the settings. `safe.bareRepository=explicit` by environment: a repository planted by the PR does not run its config.
  // `core.symlinks=false` too: the link the PR brings becomes a text file on checkout, merge and clone (the worktree is already born
  // so, repos.mjs), and reading through it does not reach an outside file. The environment wins over the repository config; `git -c` asks.
  // `quem`: { pessoa, agente, rotina }, for the Monitor screen row.
  const rodarRotina = async (pedido = {}) => { const sessao = randomUUID(); return comTurno({ ...pedido.quem, modelo: CLAUDE_CODE.ref, sessao, canal: 'rotina' }, (turno) => rodarRotinaDeEvento(pedido, sessao, turno)); };
  async function rodarRotinaDeEvento(pedido, sessao, turno) {
    const fora = Object.keys(pedido).find((k) => !CAMPOS_DA_ROTINA.includes(k));
    if (fora) throw new Error(`rodarRotina: campo desconhecido ${fora}`);
    const { conta = 'pessoal', cwd, texto, sistema = null, hookArgs, extraDirs = [], ghToken, sinal } = pedido;
    if (typeof ghToken !== 'string' || !TOKEN_GH.test(ghToken)) throw new Error('rodarRotina: token do gh ausente ou inválido');
    if (typeof texto !== 'string' || !texto.trim()) throw new Error('rodarRotina: pedido vazio');
    if (sistema !== null && typeof sistema !== 'string') throw new Error('rodarRotina: sistema precisa ser texto');
    if (typeof conta !== 'string' || !contas(raiz).contas.some((c) => c.nome === conta)) throw new Error('Conta do Claude desconhecida.');
    conferirHookArgs(hookArgs);
    if (!Array.isArray(extraDirs) || extraDirs.length > 1) throw new Error('rodarRotina: extraDirs é uma lista com no máximo a cabeça');
    const proibidas = [raizDoMotor(), raiz, home, homedir()].flatMap(formasDe);
    const base = conferirBaseDaRotina(cwd, reposDir, proibidas);
    const cabecas = extraDirs.map((d) => conferirCabecaDaRotina(d, raiz, proibidas));
    const settings = configuracaoDaRotina({ node: process.execPath, hook: HOOK_ROTINA, args: { raiz, ...hookArgs, cwd: base, ...(cabecas.length && { cabeca: cabecas[0] }) } });
    prepararConta(conta);
    const envConta = ambienteDaConta(conta);
    const guardarUso = (janelas) => { if (janelas && ligado()) limites.gravar(raiz, conta, janelas, agora()); };
    const lista = [ghToken, ...segredos()];
    const limpar = (t) => (typeof t === 'string' ? mascarar(t, lista) : t);
    const registro = { conta };
    rotinas.add(registro);
    turno.abrir();
    try {
      const r = await rodar({ bin, binArgs, cwd: base, texto, sessao, aoEvento: turno.evento, primeira: true, settings, leitura: false, livre: false, esteira: false, ferramentas: TOOLS_ROTINA, sistema,
        mcpConfig: null, provedor: null, modelo: null, ajudantes: false, pluginDirs: [PASTA_SUPERPOWERS], extraDirs: cabecas, tempoMax: TEMPO_MAX_CLAUDE_MS, sinal,
        env: somarConfigGit({ ...envConta, GH_TOKEN: ghToken }, [['safe.bareRepository', 'explicit'], ['core.symlinks', 'false']]) });
      turno.gastou(r);
      guardarUso(r?.janelas);
      if (!r || typeof r !== 'object') return r;
      return { ...r, texto: limpar(r.texto), erro: limpar(r.erro), ...(Array.isArray(r.textos) && { textos: r.textos.map(limpar) }) };
    } catch (e) {
      turno.gastou(e);
      if (e?.limite) guardarUso(e.janelas);
      const limpo = new Error(limpar(String(e?.message ?? e)));
      for (const k of CAMPOS_DO_ERRO) if (e?.[k] !== undefined) limpo[k] = e[k];
      throw limpo;
    } finally { rotinas.delete(registro); }
  }

  function cancelar({ conversa, pessoa }) {
    const t = ocupados.get(`${pessoa}:${String(conversa).toLowerCase()}`);
    if (!t) return false;
    // After Claude finished, what is left is lint, test and merge. Lint and tests stop (the commit stays on the branch and nothing
    // is merged); the merge and push, one step, finish. Without the control (closing still opening), the old way.
    if (t.fase === 'fechando') {
      if (!t.pararFecho) return { fechando: true };
      t.pararFecho.abort();
      return true;
    }
    t.parar.abort();
    return true;
  }
  // Agents that lost a project (server.mjs): their turn stops, because the worktree they work in has what is no longer theirs.
  // What is already closing finishes: the commit rereads the rule (project-subset.mjs).
  function pararQuemPerdeu(ids) {
    for (const t of ocupados.values()) if (ids.includes(t.agente) && t.fase === 'rodando') { t.perdeu = true; t.parar.abort(); }
  }
  // With model, effort and account: a page reloaded mid-turn reopens the conversation as it was.
  // Pipeline stages enter with card and stage: the card conversation adopts the turn like any other.
  // `meio`: the midway messages, so the page that opens with it running (F5) puts them where it read them.
  const andamento = (pessoa) => [...ocupados.values(), ...[...etapas].filter((t, i, todas) => todas.findIndex((x) => x.conversa === t.conversa) === i)].filter((t) => t.dono === pessoa && !t.resumo).map(({ conversa, texto, desde, esforco, conta, modelo, modeloClaude, agente, card, etapa, meio }) => ({ conversa, texto, desde, modelo, ...(card !== undefined && { modeloClaude: modeloClaude ?? null }), ...(agente && { agente }), ...(esforco && { esforco }), ...(conta && { conta }), ...(card !== undefined && { card, etapa }), ...(Array.isArray(meio) && meio.length && { meio: meio.map(({ id: idm, texto: t, anexos: a, quando, lida }) => ({ id: idm, texto: t, anexos: a, quando, lida })) }) }));


  const navegador = (conversa) => (typeof conversa === 'string' && UUID.test(conversa) ? ciclo.navegador(conversa.toLowerCase()) : 'nenhum');
  function escolherNavegador({ conversa, id }) {
    if (typeof conversa !== 'string' || !UUID.test(conversa)) throw erro(400, 'Conversa inválida.');
    if (!navegadoresDoLugar(env).some((n) => n.id === id)) throw erro(400, 'Navegador desconhecido.');
    return ciclo.escolherNavegador({ conversa: conversa.toLowerCase(), id });
  }

  const listarNavegadores = () => disponiveis({ env });

  // Asks the CLI (minimal prompt, cheap model) the current usage of the account windows. One per account at a time.
  const atualizando = new Map();
  // Does the account have something running now (a turn or the usage reading)? Rename or remove waits for it to end.
  const emUso = (conta) => atualizando.has(conta) || [...ocupados.values(), ...etapas, ...rotinas].some((t) => t.conta === conta);
  function atualizarLimites(conta) {
    if (atualizando.has(conta)) return atualizando.get(conta);
    const envConta = ambienteDaConta(conta);
    const promessa = (async () => {
      // Spends model: environment by the allow list (nothing of .env, no API key) and outside the workspace, so it does not read CLAUDE.md or project settings.
      const ambiente = { ...ambienteDoFilho(process.env), ...(envConta ?? {}) };
      for (const k of SEM_CHAVE) delete ambiente[k];
      prepararConta(conta);
      // --restricted: without the account user's settings or hooks, as in rodar.
      const r = await executarLimites(bin, ['-p', 'ok', '--model', 'haiku', '--output-format', 'stream-json', '--verbose', '--restricted', '--strict-mcp-config', '--tools', ''], { tempo: 60000, cwd: tmpdir(), ambiente });
      const fluxo = criarFluxo();
      for (const linha of String(r?.stdout ?? '').split('\n')) fluxo.linha(linha);
      const janelas = fluxo.resultado().janelas ?? null;
      if (!janelas) throw erro(502, r?.timeout ? 'O Claude demorou para responder. Tente de novo.' : 'Não consegui ler o uso dessa conta agora. Tente de novo.');
      limites.gravar(raiz, conta, janelas, agora());
      return janelas;
    })().finally(() => { atualizando.delete(conta); });
    atualizando.set(conta, promessa);
    return promessa;
  }

  return { ciclo, vagas, contarGasto, estado, enviar, mensagemNoMeio, naFrente, resumir, rodarEtapa, rodarRotina, cancelar, pararQuemPerdeu, andamento, falhas: (pessoa) => falhas.de(pessoa), navegador, escolherNavegador, listarNavegadores, contas: listarContas, atualizarLimites, emUso, usoRecente, limpar: () => ciclo.limparParadas() };
}
