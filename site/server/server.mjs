import { createServer } from 'node:http';
import { isIP } from 'node:net';
import { timingSafeEqual, createHash, randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { listarSkill, caminhoDaSkill, removerSkill, resumirSkills, salvarSkill, trocarContaDaSkill, erro, tituloDaSkill } from './skills.mjs';
import { estadoDosScripts, revogarScript } from '../../ops/skills/scripts.mjs';
import { abortarTurnoNoGateway, criarAgente } from './agent.mjs';
import { exemplosDaPessoa } from './examples.mjs';
import { contextoDaTela } from './screen.mjs';
import { criarTelegram } from './telegram.mjs';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { executorDe } from '../../ops/routines/event.mjs';
import { filaDe, pendentes, aprovar, recusar, mensagemDaProposta, linhasDoEvento, ler as lerDaEmpresa } from '../../ops/company/brain.mjs';
import { detalheDaRotina, liberarAcao, liberarArriscada } from '../../ops/approval/routines.mjs';
import { descreverHorario, HORARIO_PERSONALIZADO, lerCrons, pastaDeEstado, removerCron } from '../../ops/approval/crons.mjs';
import { agentesDaPessoa, donoDe, lerPessoas } from '../../ops/people/person.mjs';
import { aCadaLinha } from '../../ops/common/lines.mjs';
import { agentesDoRegistro, dadosDosAjustes, gravarLimite, gravarQuemUsa, limitesDosAgentes } from './settings.mjs';
import { definirQuemUsa, lerQuemUsa } from '../../ops/skills/who-uses.mjs';
import { gravarSilencio } from '../../ops/operations/silence.mjs';
import { listarCards } from '../../ops/pipeline/cards.mjs';
import { snapshot } from './state.mjs';
import { ROW_PREFIX, blockForScreen, openSourceBlock, ownersGithub, removeAgentKey, routineRows, saveAgentKey, stateOfSwitch, openSourceOn } from './open-source-screen.mjs';
import { acaoRotina, canalDaRotina, estadoEventos, estadoRotinas, rotinasLigado } from './routines-screen.mjs';
import { monitor } from './monitor.mjs';
import { ehDeEvento } from '../../ops/routines/event.mjs';
import { pastaMarcas, salvarContas, baixarMarcas } from '../../ops/connections/composio.mjs';
import { lerApps, appDoCatalogo } from '../../ops/connections/composio-apps.mjs';
import { ligarComposio } from './composio-connect.mjs';
import { ligarChaveDeModelo } from './model-key.mjs';
import { criarLoginGithub } from './github-login.mjs';
import { lerIntegracoes } from '../../ops/connections/integrations.mjs';
import { MARCA } from '../../ops/connections/browser-lock.mjs';
import { criarContasComposio, visiveisPara } from './composio-accounts-api.mjs';
import { paginaDePrints, CSP_DOS_PRINTS } from './card-screenshots.mjs';
import { claudeNoChat, lerCliente, moduloLigado } from '../../ops/common/client.mjs';
import { filaMultipessoa } from '../../ops/company/multiperson-queue.mjs';
import { whatsappAtivo, whatsappDoAgente, whatsappLigado } from '../../ops/channel/whatsapp.mjs';
import { chamarGateway, criarCanalWhatsapp, TEXTOS as TEXTOS_ZAP } from './whatsapp-channel.mjs';
import { estadoDoOpenClaw } from '../../ops/operations/spending.mjs';
import { lerPassos, lerTurnoAtual, lerTurnos, registrarPasso as gravarPasso } from '../../ops/agent/steps.mjs';
import { fimDaSaida } from '../public/steps.mjs';
import { mascarar, segredosPadrao } from '../../ops/common/mask.mjs';
import { criarRetomada, criarTurnosEmCurso, matarClaudeOrfao, notaDoContinuar, PASTA_DOS_TURNOS } from './resume-chat.mjs';
import { comHora, trocaDoTurno } from './turn-switch.mjs';
import { gastoNoGateway, turnoNoGateway } from '../../ops/agent/gateway-turn.mjs';
import { criarEsteira } from '../../ops/pipeline/pipeline.mjs';
import { criarExecutorDeRotinas } from '../../ops/routines/claude-executor.mjs';
import { filaNoBanco } from '../../ops/routines/queue.mjs';
import { criarGitHub } from '../../ops/routines/github.mjs';
import { criarAvisos } from '../../ops/pipeline/notices.mjs';
import { caminhoDaTarefa } from '../../ops/pipeline/path.mjs';
import { criarLeitorDoDeploy } from '../../ops/operations/deploy-state.mjs';
import { criarLeitorGitHub } from '../../ops/pipeline/watchdog.mjs';
import { enviosDoMotor } from '../../ops/approval/engine-sends.mjs';
import { ligarApps } from './pipeline-apps.mjs';
import { criarRotasEsteira, ligarEsteira, ROTAS_POST_ESTEIRA } from './pipeline.mjs';
import { CSP_DA_TELA } from '../../ops/pipeline/view-screen.mjs';
import { criarTarefasDoChat } from './chat-tasks-api.mjs';
import { tx } from '../../ops/common/text.mjs';
import { LIMITE_TAREFAS, ROTA_TAREFAS, chatLigado } from '../../ops/pipeline/tasks-tools.mjs';
import { criarBuscas } from '../../ops/prospecting/search.mjs';
import { chegouPorIp, ehDesteComputador, ehLoopbackDireto, ehNomeDaInstalacao } from './loopback.mjs';
import { LIMITE_TOOL, ROTA_TOOL, bancoDaProspeccao, criarRotasProspeccao, ehRotaPostProspeccao } from './prospecting.mjs';
import { createRunner as createOpenSourceRunner } from '../../ops/open-source/runner.mjs';
import { createStore as createOpenSourceStore } from '../../ops/open-source/store.mjs';
import { OPEN_SOURCE_TOOL, OPEN_SOURCE_TOOL_LIMIT } from '../../ops/open-source/route.mjs';
import { retomarNoCanal } from './resume.mjs';
import { retomarPedido } from '../../ops/approval/resume-request.mjs';
import { caminhoDaDecisao, confirmadosSemDono, daConversaDoZap, daSessao, decidir, fraseDaTool, isEngineRequest, lerAprovacao, pendentesDaPessoa, publica, publicaComReview, registroNoBanco, todasDoAgente } from '../../ops/approval/approval.mjs';
import { criarFontes } from './sources.mjs';
import { pastaFontes } from '../../ops/connections/source-search.mjs';
import { definirSenha, lerSenhas, MIN_SENHA, quemEntra } from '../../ops/people/password.mjs';
import { editarMemoria, ensinarMemoria, esquecerMemoria, listarMemoria } from './owner-memory.mjs';
import { fusoDe, gravarFuso, semFusoEscolhido } from '../../ops/common/timezone.mjs';
import { cookieDoIdioma, idiomaDoPedido, idiomaValido, traduzirFrase, traduzirHtml, traduzirResposta } from './language.mjs';
import { statusNaCloudflare } from './cloudflare-status.mjs';
import { definirFoto, fotoDe, idiomaEscolhido, LIMITE_FOTO, lerPerfil, MAX_FOTO, nomeDe, preferenciasDe, removerFoto, salvarNome, salvarPreferencias } from './profile.mjs';
import { base64 } from '../../ops/company/projects.mjs';
import { FORMATOS, INLINE, localizarArquivo } from './files.mjs';
import { MAX_ANEXO, salvarAnexo } from './attachments.mjs';
import { estadoDoAcesso, mudarAcesso } from './projects-access.mjs';
import { anotarPerdas, exigirConversa, turnoTerminou } from '../../ops/company/lost-project.mjs';
import { ARQUIVO_PROJETOS_AGENTES, agenteVe } from '../../ops/company/agent-projects.mjs';
import { acaoProjeto, arquivoDeConhecimento, colheitaDe, estadoProjetos, hojeEmSaoPaulo, imagemDoProjeto, LIMITE_ARQUIVO_PROJETO, LIMITE_IMAGEM_PROJETO, memoriaDe, projetoDe, rotinasDe } from './projects.mjs';
import { memoriaProjetosLigada, coletaFontesLigada } from '../../ops/company/project-memory.mjs';
import { FONTES as FONTES_COLETA, coletaDisponivel, contaDaColeta, gravarChave, lerChaves } from '../../ops/connections/collection-sources.mjs';
import { MAX_AUDIO_BYTES, audioLigado, transcrever } from './transcription.mjs';
import { bancoPreguicoso, estadoDoBanco } from '../../ops/common/database.mjs';
import { quandoForOPainel } from '../../ops/common/single-dashboard.mjs';
import { avisarNoTelegram } from '../../ops/prospecting/telegram-notice.mjs';
import { recuperarExecucoes } from '../../ops/prospecting/runs.mjs';
import { criarExecutor as criarExecutorDeRespostas } from '../../ops/prospecting/executor.mjs';
import { rodar as rodarDoClaude } from '../../ops/claude-code/execution.mjs';
import { importarPassos } from '../../ops/observability/import-steps.mjs';
import { BINARIO } from '../../ops/claude-code/login.mjs';
import { criarConversas } from '../../ops/company/conversations.mjs';
import { criarPush } from '../../ops/operations/push.mjs';
import { lerAvisos, marcarLidos } from '../../ops/operations/notices.mjs';
import { dispensadosNoBanco, lerChaves as lerChavesDoSino, lerItens as lerItensDoSino } from '../../ops/operations/bell-dismissed.mjs';
import { criarGastos, usoNoBanco } from '../../ops/operations/usage-log.mjs';
import { detectorDeReformulacao, sinaisNoBanco } from '../../ops/company/signals.mjs';
import { colherTudo, formatar } from '../../ops/company/harvest.mjs';
import { criarClaudeCode, DO_CARD } from './claude-code.mjs';
import { criarCapacidade } from '../../ops/pipeline/capacity.mjs';
import { pararEscoposOrfaos } from '../../ops/claude-code/scopes.mjs';
import { varrerTemporarias } from '../../ops/common/temporary.mjs';
import { adicionarConta, contaEfetiva, lerContas, prepararPasta, removerConta, renomearConta } from '../../ops/claude-code/accounts.mjs';
import { moverLimites } from '../../ops/claude-code/limits.mjs';
import { criarLimitesProvedores, gravarContaDoMenu } from './provider-limits.mjs';
import { criarLeituraDoUso, criarUsoRecente } from './usage-reading.mjs';
import { trocarReferencias } from './account-references.mjs';
import { criarLoginClaude } from './claude-login.mjs';
import { homedir } from 'node:os';
import { criarTela } from './vps-screen.mjs';
import { criarProspeccao } from '../../ops/connections/prospecting.mjs';
import QRCode from 'qrcode';
import { criarWhatsappPessoal, ROTAS_POST_WHATSAPP_PESSOAL } from './personal-whatsapp.mjs';
import { CLAUDE_CODE, MODELOS, avisoDeModelo, conecteUmModelo, conectado as provedorConectado, provedoresConectados, provedorDe, padraoDaConversa, ehClaude, ehClaudeCode, ehClaudeCodeOpencode, escolhaDaConversa, opcoesDaConversa, seletoresDosTipos, TIPOS_SO_CLAUDE_CODE, temClaudeCodeDeepseek, versaoDoClaude } from '../../ops/agent/model.mjs';
import { PRECOS, lerTetos, liberarMais, tetoDe, validarTetos } from '../../ops/operations/spending.mjs';
import { criarVisto, trocaDe } from './seen-per-engine.mjs';
import { estadoAgentes, comUltimas, opcoesDoAgente, baixarMarcasDosModelos, aplicarAgente, etapaDoPedido, proporRotinaDoModelo, naFila } from './agents.mjs';
import { botDaRevy, botDaTela, conectarTelegram, desconectarTelegram, estadoTelegram } from './agents-telegram.mjs';
import { cancelarPareamento, esperarPareamento, iniciarPareamento, linkDoPareamento } from './telegram-pairing.mjs';
import { agenteDoZap, criarLigacaoWhatsapp, numeroDoDono } from './connect-whatsapp.mjs';
import { motorDoAgente, mesmoAgente } from './agent-conversation.mjs';
import { criarAvisoDeAgente, preferenciasNoBanco, NIVEIS as NIVEIS_DE_AVISO, RESPONDEU, INTERROMPIDA, avisoDaVoz } from '../../ops/operations/agent-notice.mjs';
import { nomeDaAcao } from '../../ops/approval/autonomy.mjs';
import { comAutonomia, liberarSempre, mudarAutonomia, naTabela, tirarSempre } from '../../ops/approval/autonomy-database.mjs';
import { definirCor, idDaEntrada, idValido, lerAgentes, pessoaDaEntrada, REVY, reivindicarApresentacao, devolverApresentacao, concluirApresentacao } from '../../ops/agent/agents.mjs';
import { pedidoDeApresentacao, comFormatoDoPainel, proporRotinaDaFala, rotinasDoAgente } from './presentation.mjs';
import { cuidarDasSessoesPeloGateway, entregaDoAmbiente, gerarConfigPeloGatewayAssincrono } from '../../ops/operations/timer.mjs';
import { criarValidador } from '../../ops/operations/validator.mjs';
import { criarRotinasNoChat } from '../../ops/routines/in-chat.mjs';
import { adicionarPessoa, definirTelegramPelaTela, definirTimesheet, estadoPessoas, pessoaValida, salvarAgentesDaPessoa, salvarPessoa } from './people.mjs';
import { contaDaEntrada, telegramMultipessoaLigado } from '../../ops/channel/telegram-people.mjs';
import { LIMITE_CANAL, ROTA_CANAL_TELEGRAM, abrirCanalInterno } from '../../ops/channel/telegram-dashboard.mjs';
import { cardLigado, desligarCard, ligarCard, marcarFoco } from '../../ops/channel/telegram-cards.mjs';
import { cardDe, criarTelegramNoPainel } from './telegram-dashboard.mjs';
import { listarPendencias } from '../../ops/prospecting/pending.mjs';
import { idDaConversa } from '../../ops/channel/history.mjs';
import { arquivoConexao, arquivoPessoas, relativo } from "../../ops/common/paths.mjs";
import { reiniciar as reiniciarServicos } from '../../ops/operations/service.mjs';
import { criarSessoes } from './sessions.mjs';
import { COMECAR, comecarALigar, cookieDoDestino, criarEntrada, pedidoDoApp } from './entrance.mjs';
import { criarBilhetes, criarCodigos, lerInicial, RECENTE_MS } from './ticket.mjs';
import { COMANDO as COMANDO_ENTRAR, PASTA_DO_ROOT } from '../../ops/docker/signin.mjs';
import { criarSenha, emailDoGoogle, ficouParaDepois, semConta as instalacaoSemConta, tirarGoogle, usuarioDaPessoa } from '../../ops/people/account.mjs';
import { configDoGoogle, criarGoogleLogin } from './google-login.mjs';
import { criarAparelhos, criarLimites } from './entrance-limit.mjs';
import { senhaDaTela } from './vps-screen.mjs';
import { arquivoDoMarcador, criarOcupacao } from '../../ops/operations/busy.mjs';
import { criarVoz, opcoesDaVoz, normalizarVoz, validarVoz, AJUSTES_PADRAO } from './voice.mjs';
import { lerVozDoCliente, gravarVozNoCliente } from './voice-settings.mjs';
import { fontesDaPessoa, iniciarPanorama } from './voice-overview.mjs';
import { raizDoMotor, raizDoWorkspace } from "../../ops/common/roots.mjs";
import { gravarAtomico } from '../../ops/common/util.mjs';
import { criarVersaoEstatica, GUARDAR } from './static-version.mjs';
import { adiantar } from './page-preload.mjs';
import { busyChat } from './busy-chat.mjs';
import { comprimivel, criarCompressao, formaAceita } from './compression.mjs';

const PASTA = dirname(fileURLToPath(import.meta.url));
const PUBLICA = resolve(PASTA, '../public');
const COMUM = resolve(PASTA, '../../ops/common');
// html pages: route -> file in site/public/. They go through pagina(), which fits in the trail.
export const PAGINAS = {
  '/': 'team.html', '/mapa': 'index.html', '/conexoes': 'connections.html', '/configuracoes': 'setup.html', '/ajustes': 'settings.html', '/perfil': 'profile.html', '/memoria': 'memory.html', '/projetos': 'projects.html', '/pessoas': 'people.html',
  '/skill': 'skill.html', '/conversa': 'conversation.html', '/vps': 'vps.html', '/whatsapp': 'whatsapp.html',
  // Routines screen (piece 11): only with the rotinas module, read on each request, and only the owner.
  '/rotinas': 'routines.html',
  // Monitor: what agents answered, failed and spent. Only the owner; the item stays in the person's menu.
  '/monitor': 'monitor.html',
  // Developer board (delivery 1): only with the desenvolvedor module, read on each request, and only the owner.
  '/quadro': 'board.html',
  // Prospecting agent's leads board: only with the prospeccao module, read on each request, and only the owner.
  '/prospeccao': 'leads-board.html',
  // Create and configure agent: only the owner (the API refuses others); the trail lights up Team.
  '/agentes/novo': 'agent-new.html', '/agente': 'agent.html',
};
// The two browser modules that live in ops/common because the backend also imports them.
const COMUNS = { '/diff.mjs': 'diff.mjs', '/model-queue.mjs': 'model-queue.mjs' };
// `?v=` on the dashboard addresses, for the browser to keep JS, CSS and fonts between pages (site/server/static-version.mjs).
const VERSAO = criarVersaoEstatica({ pastas: [PUBLICA], arquivos: Object.fromEntries(Object.entries(COMUNS).map(([e, n]) => [e, resolve(COMUM, n)])) });
// The per-agent board, in place of the three-lane one, for the Developer with the tasks chat on (esteira.chat).
const QUADRO_POR_AGENTE = 'agents-board.html';
const comprimir = criarCompressao();
// All the rest of site/public/ goes out by extension, with a session. Html only through the PAGINAS table.
const TIPOS = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.ttf': 'font/ttf', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
};
// Dashboard image built in JS (character, icon) takes no `?v=`: instead of `no-store`, it stays kept one day and another
// week serving while the browser checks behind, with ETag so the check returns 304 without body.
const IMAGEM_GUARDADA = 'private, max-age=86400, stale-while-revalidate=604800';
// Path of a static file in site/public/, or null. Bars `..`, names starting with _ or .,
// tests and anything leaving the folder.
// The path as arquivoPublico resolves it (decoded, lowercase); if it does not decode, the raw one counts.
function caminhoDecodificado(caminho) {
  try { return decodeURIComponent(caminho).toLowerCase(); } catch { return caminho; }
}
function arquivoPublico(caminho) {
  let decodificado;
  try { decodificado = decodeURIComponent(caminho); } catch { return null; }
  if (decodificado.includes('\0') || decodificado.includes('\\')) return null;
  const partes = decodificado.split('/').slice(1);
  if (!partes.length || partes.some(p => !p || p.startsWith('.') || p.startsWith('_'))) return null;
  const nome = partes.at(-1), ponto = nome.lastIndexOf('.');
  const tipo = ponto > 0 ? TIPOS[nome.slice(ponto).toLowerCase()] : undefined;
  if (!tipo || nome.includes('.test.')) return null;
  const arquivo = resolve(PUBLICA, ...partes);
  if (!arquivo.startsWith(PUBLICA + sep)) return null;
  return { arquivo, tipo };
}
// Prerendering (Speculation Rules): hovering a dashboard link already builds the page in the background, and the click switches
// at once. Screen stays out (it would open the noVNC connection for nothing), as do login, APIs and noVNC. `/mapa?fila` too: opens the drawer and marks the notices read. A prerendered
// page stays hidden, so the push presence ping does not run; the dashboard POSTs only go out with a click.
const ESPECULACAO = JSON.stringify({
  prerender: [{
    where: { and: [{ href_matches: '/*' }, { not: { href_matches: ['/whatsapp', '/whatsapp\\?*', '/canal-whatsapp', '/canal-whatsapp\\?*', '/vps', '/vps\\?*', '/mapa\\?fila*', '/entrar', '/entrar\\?*', '/entrar/*', '/api/*', '/tela/*'] } }] },
    eagerness: 'moderate',
  }],
});
// The sidebar (rail.html) is one: each page brings the <!--trilho--> mark and the server fits it in,
// lighting up the item of the requested page. The Screen item already comes ready from here: visible for the owner, out of the HTML
// for others. Deciding in the browser made the trail jump on each page and vanish with the item when the check took long.
const TRILHO_ATIVO = { '/': 'equipe', '/mapa': 'mapa', '/conexoes': 'conexoes', '/configuracoes': 'configuracoes', '/ajustes': 'ajustes', '/skill': 'skills', '/projetos': 'projetos', '/pessoas': 'pessoas', '/perfil': 'perfil', '/memoria': 'memoria', '/vps': 'tela', '/whatsapp': 'whatsapp', '/rotinas': 'rotinas', '/monitor': 'monitor', '/quadro': 'equipe', '/prospeccao': 'equipe', '/agentes/novo': 'equipe', '/agente': 'equipe' };
async function pagina(arquivo, caminho, dono = false, fila = false, rotinas = false, ocultar = [], idioma = 'pt', raiz = null, { consulta = '', navegador = '' } = {}) {
  // The time zone goes on <html>, like the language; `data-fuso-vazio` asks the page for the device one (new installation, only with the owner).
  const html = (await readFile(resolve(PUBLICA, arquivo), 'utf8')).replace('<html lang="pt-BR"', `$& data-fuso="${fusoDe(raiz)}"${dono && semFusoEscolhido(raiz) ? ' data-fuso-vazio' : ''}`);
  if (!html.includes('<!--trilho-->')) return traduzirHtml(idioma, html);
  let trilho = await readFile(resolve(PUBLICA, 'rail.html'), 'utf8');
  // Owner-only items (Screen, WhatsApp) carry data-dono; the Proposals one carries data-fila and only appears with the multi-person queue (ops/company/multiperson-queue.mjs).
  trilho = dono ? trilho.replace(/(<a [^>]*) data-dono hidden>/g, '$1>') : trilho.replace(/^<a [^>]*data-dono.*\r?\n/gm, '');
  trilho = fila ? trilho.replace(/(<a [^>]*) data-fila hidden>/g, '$1 data-fila>') : trilho.replace(/^<a [^>]*data-fila.*\r?\n/gm, '');
  // Routines stays in the main trail, only for the owner (data-dono) and with the screen on; off, the item leaves whole.
  if (!rotinas) trilho = trilho.replace(/^<a [^>]*data-rotinas.*\r?\n/gm, '');
  // Screens the workspace removed from the dashboard (config/cliente.json > ocultar) leave the menu entirely.
  for (const s of ocultar) trilho = trilho.replace(new RegExp(`^<a [^>]*data-s="${s}".*\r?\n`, 'm'), '');
  // The dashboard version this page came out with: the "New dashboard version" pill compares with /api/versao-painel.
  trilho = trilho.replace('data-versao=""', `data-versao="${VERSAO.geral()}"`);
  // The per-agent board belongs to the agent: lights up its face on the list (rail.js), not Team.
  const doAgente = arquivo === QUADRO_POR_AGENTE ? new URLSearchParams(consulta).get('agente') : null, ativo = TRILHO_ATIVO[caminho];
  const aceso = /^[\w-]+$/.test(doAgente ?? '') ? trilho.replace('id="sb-lista"', `id="sb-lista" data-atual="${doAgente}"`) : trilho.replace(`data-s="${ativo}"`, `data-s="${ativo}" aria-current="page"`);
  const pronta = traduzirHtml(idioma, html.replace('<!--trilho-->', () => aceso));
  // Page modules and reads requested already in <head>, instead of in cascade.
  return adiantar(pronta, { caminho, consulta, idioma, versao: VERSAO, navegador });
}
// The manifest and icons are fetched without cookie by the browser, and the sign-in page uses the font and mesh; the service worker needs the root
// to apply to the whole dashboard. Nothing here has data.
const PUBLICOS = {
  '/signin.css': ['signin.css', 'text/css; charset=utf-8'],
  '/signin.js': ['signin.js', 'text/javascript; charset=utf-8'],
  '/google-in-app.mjs': ['google-in-app.mjs', 'text/javascript; charset=utf-8'],
  '/characters/ideias.png': ['characters/ideias.png', 'image/png'],
  '/background.svg': ['background.svg', 'image/svg+xml'],
  '/revy-tokens.css': ['revy-tokens.css', 'text/css; charset=utf-8'],
  '/theme.js': ['theme.js', 'text/javascript; charset=utf-8'],
  '/fonts/manrope.ttf': ['fonts/manrope.ttf', 'font/ttf'],
  '/fonts/sora.ttf': ['fonts/sora.ttf', 'font/ttf'],
  '/fonts/jetbrains-mono.ttf': ['fonts/jetbrains-mono.ttf', 'font/ttf'],
  '/favicon.svg': ['favicon.svg', 'image/svg+xml'],
  '/manifest.webmanifest': ['manifest.webmanifest', 'application/manifest+json'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/sw-cache.js': ['sw-cache.js', 'text/javascript; charset=utf-8'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
  '/icon-maskable.png': ['icon-maskable.png', 'image/png'],
  '/icon-apple.png': ['icon-apple.png', 'image/png'],
};
// Addresses from before the English names, still asked for by a tab left open or an app installed on the phone. They answer with the
// new file, under the new address's rules (session, cache).
const ENDERECOS_ANTIGOS = {
  '/tema.js': '/theme.js', '/entrar.css': '/signin.css', '/entrar.js': '/signin.js', '/fundo.svg': '/background.svg',
  '/fila-modelo.mjs': '/model-queue.mjs', '/google-no-app.mjs': '/google-in-app.mjs',
  '/icone-192.png': '/icon-192.png', '/icone-512.png': '/icon-512.png', '/icone-apple.png': '/icon-apple.png', '/icone-mascara.png': '/icon-maskable.png',
  // What the open page only loads on demand.
  '/claude-contas.js': '/claude-accounts.js', '/ajustes-skills.mjs': '/settings-skills.mjs', '/agente-sozinho.mjs': '/agent-autonomy.mjs',
  '/tarefa-popup.mjs': '/task-popup.mjs', '/tarefa-popup.css': '/task-popup.css', '/tarefa-acoes.mjs': '/task-actions.mjs', '/pegar-rapido.mjs': '/quick-fetch.mjs', '/fila.js': '/queue.js',
  '/voz-perfil.js': '/voice-profile.js', '/voz-tela.js': '/voice-screen.js', '/voz-worklet.js': '/voice-worklet.js', '/voz.css': '/voice.css',
  '/personagens/team-all-caught-up.webp': '/characters/team-all-caught-up.webp',
};
// Base64 takes 4/3 of the audio, plus the JSON frame.
const LIMITE_CORPO_AUDIO = Math.ceil(MAX_AUDIO_BYTES * 4 / 3) + 1024;
// A whole conversation goes on each write: 100 messages with steps pass 256 KB.
const LIMITE_CONVERSA = 2 * 1048576;
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' blob:; form-action 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
// noVNC paints the server's JPEG/PNG rectangles by loading them as <img src="data:...">; without data: the draw
// queue locks and the screen goes gray. Only /vps opens this exception.
const CSP_VPS = CSP.replace("img-src 'self' blob:", "img-src 'self' blob: data:");
// Voice: the browser talks straight to Google by WebSocket. Only the owner's /conversa, with the voz module on; off, the usual CSP applies.
const CSP_VOZ = CSP.replace("connect-src 'self'", "connect-src 'self' wss://generativelanguage.googleapis.com");
const ROTA_VOZ_PERFIL = '/api/perfil/voz';
const ROTAS_VOZ = ['/api/agente/voz/iniciar', '/api/agente/voz/contexto', '/api/agente/voz/ferramenta', '/api/agente/voz/fala', '/api/agente/voz/encerrar'];
// Over https the session goes under the __Host- name, which the browser only accepts from the host itself: an app opened on a subdomain (apps-port.mjs)
// put another painel_sessao on top and broke the login. Over http, where that name does not exist, it is the usual one.
const COOKIE = 'painel_sessao', COOKIE_HTTPS = `__Host-${COOKIE}`;
const SESSAO_MS = 90 * 24 * 3600000;
// How long an /api/claude-contas/esperar call holds the request: below the minute of proxies and browsers.
const ESPERA_DO_LOGIN_MS = 50_000;
// ops/company/brain.mjs errors are short sentences without status: the dashboard gives the status from the sentence.
function erroDaFila(falha) {
  if (falha.status) return falha;
  if (/o arquivo mudou desde a proposta/.test(falha.message)) return erro(409, 'O arquivo mudou desde a proposta. Recuse e peça de novo.');
  if (/não está pendente/.test(falha.message)) return erro(404, 'Essa proposta não está mais pendente.');
  return erro(400, falha.message);
}
const sha = valor => createHash('sha256').update(valor).digest('hex');
const digest = valor => createHash('sha256').update(valor).digest();

function cookieSessao(cabecalho, procurado = COOKIE) {
  for (const parte of typeof cabecalho === 'string' ? cabecalho.split(';') : []) {
    const [nome, valor] = parte.trim().split('=');
    if (nome === procurado) return valor || '';
  }
  return '';
}
// Whoever signed in before the new name still brings the old one: it counts until the person signs in again or out. Over http the new one is ignored: there
// whoever had set it would be another program on localhost.
const tokenDaSessao = (cabecalho, https) => (https && cookieSessao(cabecalho, COOKIE_HTTPS)) || cookieSessao(cabecalho);
const semSessao = (nome, https) => `${nome}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${https ? '; Secure' : ''}`;
// Session mark the page JS reads (quick-fetch.mjs): the data the browser keeps stays in a cache with it in the
// name, so another session (another person in the same browser) never opens the previous one's. Gives access to nothing:
// the server does not read it, and it is a hash of the token, not the token.
const COOKIE_VISTA = 'painel_vista';
const vistaDe = token => sha(`painel-vista\0${token}`).slice(0, 24);

// `dominio` is the tunnel's public address (PAINEL_DOMINIO): behind Cloudflare the Origin is it, over https.
function origemPermitida(pedido, dominio = null) {
  if (!pedido.headers.origin) return true;
  // With Referrer-Policy no-referrer the browser sends Origin: null on the page's own forms.
  if (pedido.headers.origin === 'null') return pedido.headers['sec-fetch-site'] === 'same-origin';
  let origem;
  try { origem = new URL(pedido.headers.origin); } catch { return false; }
  if (dominio && origem.protocol === 'https:' && origem.host === dominio) return true;
  return ['http:','https:'].includes(origem.protocol) && origem.host === pedido.headers.host;
}

async function corpo(pedido, limite) {
  let tamanho=0; const partes=[];
  for await (const parte of pedido.iterator({destroyOnReturn:false})) { tamanho+=parte.length; if(tamanho>limite) {pedido.resume();throw erro(413,'Pedido acima do limite.');} partes.push(parte); }
  return Buffer.concat(partes).toString('utf8');
}

function proteger(resposta) {
  resposta.setHeader('Content-Type', 'text/plain; charset=utf-8');
  resposta.setHeader('Cache-Control', 'no-store');
  resposta.setHeader('X-Content-Type-Options', 'nosniff');
  resposta.setHeader('Referrer-Policy', 'no-referrer');
  resposta.setHeader('Content-Security-Policy', CSP);
  // The logins open another tab and the dashboard needs to keep it in hand: hence allow-popups.
  resposta.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
  resposta.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  // By this mark the agents' browser recognizes the dashboard at any address and leaves it (ops/connections/browser-lock.mjs).
  resposta.setHeader('Server-Timing', MARCA);
}

// git may take seconds (push without network, rebase): runs git-sync in a separate process so the dashboard keeps answering.
// Without `mensagem` the commit says what changed ("Update MEMORY.md"); the author is always the owner (config/identidade-git.json).
export function sincronizarEmFilho({ raiz, mensagem, apenas }) {
  return new Promise((ok, falha) => execFile(process.execPath, [resolve(PASTA, '../../ops/company/git-sync.mjs'), '--raiz', raiz, ...(mensagem ? ['--mensagem', mensagem] : []), '--apenas', apenas.join(',')], { timeout: 150000 }, (problema, saida) => {
    // The script exits with 2 when there is an alert, but the result stays in the output.
    try { ok(JSON.parse(saida)); } catch { falha(problema ?? new Error('git-sync sem resultado')); }
  }));
}

// Where a source's OAuth login returns to. Local: http on the host itself. Through the VPS (PAINEL_DOMINIO), only the request that
// arrived by the tunnel with the domain host returns, and over https: it is the address the outside app (Linear etc.) reaches.
export function enderecoDeRetorno(pedido) {
  const origem = origemDoPainel(pedido);
  return origem && `${origem}/api/fontes/retorno`;
}
// `portas`: only these count on the host itself. Without them a program on this machine would ask the return to its port.
export function origemDoPainel({ host, dominio, doTunel, portas = null }) {
  const h = String(host ?? '').trim().toLowerCase(), local = /^(?:localhost|127\.0\.0\.1):(\d+)$/.exec(h);
  if (local) return !portas || portas.includes(Number(local[1])) ? `http://${h}` : null;
  if (dominio && doTunel && h === dominio) return `https://${dominio}`;
  return null;
}

// `doRoot`: where the owner's terminal leaves the ticket and code in the container, and whose the file must be (ticket.mjs).
export function criarServidor({ raiz, senha, doRoot = { pasta: PASTA_DO_ROOT, uid: 0 }, buscarGoogle = (...a) => fetch(...a), autonomia: autonomiaDada = null, telaVps = criarTela(), agora = () => Date.now(), env, prospeccao = criarProspeccao({ env: env ?? process.env }), canalWhatsapp = criarCanalWhatsapp({ raiz, agora }), agente = criarAgente({ raiz, env }), sincronizar = sincronizarEmFilho, reiniciar = reiniciarServicos, regenerarConfig = null, validador = null, comandoGateway = undefined, esperaPareamentoMs = undefined, buscarMcp = fetch, buscarProvedor = fetch, loginGithub = criarLoginGithub({ env: env ?? process.env }), pausaSync = 1000, periodoVarredura = 60000, buscar, buscarTelegram, telegram = criarTelegram({ raiz, ambiente: env ?? process.env, buscar: buscarTelegram, agora }), audio = { ligado: () => audioLigado(env ?? process.env), transcrever: (dados) => transcrever(dados, { ambiente: env ?? process.env }) }, conferirTelegram = false, conferirWhatsapp = false, retomar = (r, decisao) => retomarNoCanal(raiz, r, decisao), retomarColaborador = (r, decisao) => retomarPedido({ raiz, aprovacao: r, decisao }), estadoOpenClaw, buscarContas, buscarMarcas, buscarFontes, buscarApps = fetch, buscarGithub = fetch, ownersLogin = ownersGithub, banco = bancoPreguicoso({ raiz, env: env ?? process.env }), fila = filaNoBanco(typeof banco === 'function' ? banco : async () => banco), conversas = criarConversas(banco), aprovacoes = registroNoBanco(banco), push = criarPush({ raiz, abrirBanco: banco, env: env ?? process.env }), gastos = criarGastos(banco), claudeCode = criarClaudeCode({ raiz, env: env ?? process.env, estadoPassos: () => estadoOpenClaw ?? estadoDoOpenClaw() }), limitesProvedores = criarLimitesProvedores({ raiz, env: env ?? process.env, agora }), sinais = sinaisNoBanco(banco), uso = usoNoBanco(banco), sino = dispensadosNoBanco(typeof banco === 'function' ? banco : async () => banco), ocupacao = null, fontes = criarFontes({ raiz, env: env ?? process.env, buscar: buscarFontes, buscarMarcas: buscarFontes, pausa: buscarFontes ? async () => {} : undefined }),
  conectarVoz, voz = criarVoz({ env: env ?? process.env, agora, conectar: conectarVoz, ajustes: () => lerVozDoCliente(raiz), panorama: ({ pessoa, camadas }) => iniciarPanorama({ fontes: fontesDaPessoa({ raiz, pessoa, dono: true, env: env ?? process.env }).filter((f) => f.id === 'pessoa' || camadas?.[f.id] !== false) }) }), casaClaude = homedir(), deploy = criarLeitorDoDeploy({ motor: raizDoMotor() }), loginClaude = criarLoginClaude({ home: casaClaude, env: env ?? process.env }), esteira: esteiraInjetada, preferenciasDeAviso: preferenciasInjetadas = null, recomecarSessoes = null, buscasDaProspeccao: buscasInjetadas, conexaoDaProspeccao: conexaoInjetada, acordarDaProspeccao: acordarInjetado, printsDaProspeccao: printsInjetados, turnosDoChat = criarTurnosEmCurso({ pasta: PASTA_DOS_TURNOS(raiz) }), lerGateway = null, pararUnidade = pararScopeDoChat, abortarNoGateway = (t) => abortarTurnoNoGateway({ raiz, entrada: t.entrada ?? t.dono, conversa: t.conversa.toLowerCase(), env: env ?? process.env }), matarOrfao = (t) => matarClaudeOrfao({ pid: t.processo.pid, marca: t.conversa }), esperasDaRetomada = {}, vez = null }) {
  // Telegram state for the Health block. Asking the bot costs a network trip, so it stays
  // kept for one minute and is renewed in the background: the dashboard read never waits for it.
  const logosFalhas = new Map(); // catalog app logo that did not come: slug -> time of the attempt
  const canal = { estado: undefined, quando: -Infinity, lendo: false };
  // A running conversation holds the automatic deploy (ops/operations/busy.mjs); without `ocupacao` (tests) marks nothing.
  const durante = (fn, opcoes) => (ocupacao ? ocupacao.durante(fn, opcoes) : fn());
  // Who is using Claude or OpenCode now: what runs on Claude Code counts alone; on the gateway, only the OpenCode model.
  const usoRecente = claudeCode.usoRecente ?? criarUsoRecente({ agora });
  const noGateway = (escolha, fn) => (provedorDe(escolha?.modelo) === 'opencode-go' ? usoRecente.durante(fn) : fn());
  // New gateway config, generated and validated before counting (ops/operations/timer.mjs); with `validador`, without starting the CLI each time.
  const regenerar = regenerarConfig ?? gerarConfigPeloGatewayAssincrono(raiz, { validador });
  // Resume after restarting (resume-chat.mjs): the turns the previous dashboard left midway. Each engine's route writes the
  // running turn (turnosDoChat.abrir) and deletes it when the exchange is already in the database; what is left is resumed on start
  // (servidor.retomarChat, called by iniciar()). Here is what the route does after the reply: database, spend, routine and push.
  const estadoDosPassos = () => estadoOpenClaw ?? estadoDoOpenClaw();
  // The midway ones the agent did not get to read (claude-code.mjs `naoLidas`): stay in the conversation after the reply, as pending
  // questions (`naoLida`), so they do not vanish if the page reloads before the HTTP response. The live page puts them back in its
  // queue and the next save rewrites the conversation without them; one opening later shows them with the Send button (conversation.js).
  const pendentesDoMeio = (r) => (Array.isArray(r?.naoLidas) ? r.naoLidas : []).filter(m => typeof m?.texto === 'string' && m.texto.trim()).map(m => ({ role: 'user', texto: m.texto, naoLida: true, ...(Number.isFinite(m.quando) && { quando: m.quando }), ...(m.anexos?.length && { anexos: m.anexos.map(nome => ({ nome })) }) }));
  const horaDaTroca = (agente, falas, desde) => (agente && esteiraLigada() && chatLigado(raiz, agente) ? comHora(falas, desde, agora()) : falas);
  const gravarRetomado = async (t, r) => {
    const anexos = Array.isArray(t.anexos) && t.anexos.length ? t.anexos.map(nome => ({ nome })) : null;
    const pergunta = { role: 'user', texto: t.texto ?? '', ...(typeof t.skill === 'string' && { skill: t.skill }), ...(anexos && { anexos }), ...(t.sobre && { tarefa: t.sobre.numero }) };
    const texto = mascarar(String(r.mensagem ?? ''), segredosPadrao()) || '(sem texto)';
    const modelo = r.modelo ?? t.modelo ?? t.escolha?.modelo ?? null;
    const fala = { role: 'assistant', texto, ...(modelo && { modelo }), ...(Number.isFinite(r.custo) && { custo: r.custo }), ...(r.uso && { uso: r.uso }), ...(r.interrompido && { interrompido: true, continuar: r.continuar }), retomada: true };
    const comConta = t.motor === 'claude-code' && typeof t.conta === 'string' && contasClaudeLigado();
    try {
      await conversas.registrar(t.dono, { id: t.conversa, projeto: typeof t.projeto === 'string' ? t.projeto : null, modelo: t.motor === 'claude-code' ? (t.modelo ?? null) : (t.escolha?.modelo ?? null), esforco: (t.motor === 'claude-code' ? t.esforco : t.escolha?.esforco) ?? null, ...(t.agente && { agente: t.agente }), ...(comConta && { contaClaude: t.conta }), mensagens: [...horaDaTroca(t.agente, trocaDoTurno(pergunta, r, fala), t.comecou ?? t.desde), ...pendentesDoMeio(r)] });
    } catch (e) { if (!e?.status) console.error(`Painel: a conversa retomada não foi gravada: ${e?.message ?? e}`); }
    if (t.agente) turnoTerminou(raiz, t.agente, t.conversa.toLowerCase(), t.comecou ?? t.desde, agora());
    // Reply copied from the gateway: the turn did not go through agente.enviar, which would tell the other engine what it missed.
    if (r.recuperada) criarVisto({ raiz }).respondeu('gateway', t.conversa, trocaDe(t.texto, r), segredosPadrao());
    if (t.motor === 'openclaw') {
      // Copied from the gateway or interrupted: nobody measured the turn, and the spend comes from the transcript.
      const custo = Number.isFinite(r.custo) ? r.custo : await gastoNoGateway({ estado: estadoDosPassos(), entrada: t.entrada ?? t.dono, conversa: t.conversa, desde: t.comecou ?? t.desde });
      if (Number.isFinite(custo)) { try { await gastos.registrar({ pessoa: t.dono, conversa: t.conversa, modelo, custo }); } catch { /* without database */ } }
    }
    if (!r.interrompido && !r.parado && t.podePropor) { try { await proporRotinaDaFala(raiz, t.dono, t.agente ?? REVY, texto, agora()); } catch { /* the speech already went */ } }
    // The usual agent notice: "Answered" only in Everything of Notify me; a reply cut by the restart asks the owner. Never throws.
    await avisoDeAgente.avisar({ pessoa: t.dono, agente: t.agente ?? null, evento: r.interrompido ? 'interrompida' : 'resposta', titulo: r.interrompido ? INTERROMPIDA : RESPONDEU, conversa: t.conversa });
  };
  // The conversation row in the database: null if it does not exist, undefined if the database did not answer.
  const gravadaDe = async (conversa, pessoa) => { try { return typeof conversa === 'string' ? await conversas.daPessoa?.(conversa.toLowerCase(), pessoa) ?? null : null; } catch { return undefined; } };
  // Agent that lost a project: its Claude Code turn stops (the folder it works in has the project) and the conversations on
  // Telegram and WhatsApp restart. The gateway is slow and may be down: does not hold the response, and the timer passes again.
  const quemPerdeuProjeto = (desde) => {
    let perderam = [];
    try { perderam = Object.entries(anotarPerdas(raiz, desde)).filter(([, quando]) => quando >= desde).map(([id]) => id); } catch { /* unreadable rule: each use already closes */ }
    if (!perderam.length) return;
    claudeCode?.pararQuemPerdeu?.(perderam);
    Promise.resolve().then(() => recomecarSessoes?.()).catch((e) => console.error(`Painel: as conversas de ${perderam.join(', ')} no Telegram e no WhatsApp não recomeçaram; o timer tenta de novo: ${e?.message ?? e}`));
  };
  // Does the conversation go on with this agent? No, if it lost a project after it started (ops/company/lost-project.mjs).
  const exigirQueContinue = (agenteId, conversa, gravada, comecou = agora()) => exigirConversa(raiz, agenteId, { conversa, projeto: gravada?.projeto ?? null, desde: gravada === undefined ? undefined : gravada ? new Date(gravada.criada).getTime() : comecou, agora: agora() });
  // The resend, by the same engine and with the same route request. Deleted agent: 404, and the conversation keeps Continue.
  const rodarRetomado = async (t, { nota, meioAntes, unidade, aoMeio, aoProcesso }) => {
    const motor = t.agente ? motorDoAgente(raiz, t.dono, t.agente) : null;
    if (motor) exigirQueContinue(motor.agente, t.conversa.toLowerCase(), await gravadaDe(t.conversa, t.dono), t.comecou ?? t.desde);
    const texto = typeof t.texto === 'string' && t.texto.trim() ? comFormatoDoPainel(t.texto) : t.texto;
    if (t.motor === 'claude-code') {
      return claudeCode.enviar({ texto, conversa: t.conversa, esforco: t.esforco ?? undefined, pessoa: t.dono, conta: t.conta ?? undefined, anexos: t.anexos?.length ? t.anexos : undefined, modelo: t.modelo ?? undefined,
        ...(typeof t.skill === 'string' && { skill: t.skill, chamada: t.chamada === true }), ...(t.projeto && { projeto: t.projeto }), ...(t.resumo && { resumo: t.resumo }), ...(motor && { agente: motor.agente }),
        ouvirNoMeio: true, nota, meioAntes, aoMeio, aoProcesso,
        ...comTarefas({ pessoa: t.dono, agente: motor?.agente, conversa: t.conversa, escolha: { modelo: t.modelo ?? null, conta: t.conta ?? null, esforco: t.esforco ?? null }, desde: t.comecou ?? t.desde, refeito: true, sobre: t.sobre ?? null }) });
    }
    if (motor?.soClaudeCode) throw erro(409, 'Este agente não roda nesse modelo. Escolha outro no seletor.');
    return noGateway(t.escolha, () => agente.enviar({ texto, conversa: t.conversa, ...(typeof t.skill === 'string' && { skill: t.skill, chamada: t.chamada === true }), ...(t.anexos?.length && { anexos: t.anexos }), ...(t.projeto && { projeto: t.projeto }), ...(t.navegador && { navegador: t.navegador }),
      ...(t.tela && { tela: t.tela }), ...(t.criar && { criar: t.criar }), ...(t.resumo && { resumo: t.resumo }), escolha: t.escolha ?? {}, pessoa: t.sessao ?? undefined, ...(motor && { entrada: motor.entrada, agente: motor.agente }), nota, unidade,
      ouvirNoMeio: true, meioAntes, aoMeio, gastoDesde: t.comecou ?? t.desde }));
  };
  // The "the dashboard restarted" line in the live steps; the midway ones going in through the note count as read (the screen moves them up).
  const marcarRetomada = (t, modo, lidas = []) => {
    for (const id of lidas) gravarPasso(estadoDosPassos(), t.conversa.toLowerCase(), { tipo: 'lida', id }, { agora: agora(), segredos: segredosPadrao() });
    gravarPasso(estadoDosPassos(), t.conversa.toLowerCase(), { tipo: 'retomada', modo }, { agora: agora(), segredos: segredosPadrao() });
  };
  const retomada = criarRetomada({
    turnos: turnosDoChat, agora, durante, rodar: rodarRetomado, gravar: gravarRetomado, marcar: marcarRetomada, pararUnidade, abortarNoGateway, matarOrfao,
    lerGateway: lerGateway ?? ((t) => turnoNoGateway({ estado: estadoDosPassos(), entrada: t.entrada ?? t.dono, conversa: t.conversa.toLowerCase(), desde: t.desde })),
    ...esperasDaRetomada,
  });
  // Claude Code is born before the server (iniciar): its spend on the OpenCode key goes into Consumption through here.
  claudeCode?.contarGasto?.((g) => gastos.registrar(g));
  // A conversation answers on one engine at a time: each engine's lock only sees its own, and the person may switch model with a turn
  // midway. Holds from entering the route until the reply is written, and keeps the turn's agent. In memory: the restart releases it, and the
  // turn it cut stays with the resume. A midway message goes in by another route (no-meio) and does not pass here.
  const conversasEmCurso = new Map();
  const ocuparConversa = (quem, conversa, agente = null) => {
    if (typeof conversa !== 'string') return () => {};
    const chave = `${quem}:${conversa.toLowerCase()}`, turno = { agente };
    if (conversasEmCurso.has(chave)) throw busyChat(OCUPADA);
    conversasEmCurso.set(chave, turno);
    return () => { if (conversasEmCurso.get(chave) === turno) conversasEmCurso.delete(chave); };
  };
  // What an agent has midway, for delete to wait: an open card of its or a turn (chat, resume, routine, Telegram).
  const trabalhoDoAgente = async (id) => {
    const card = esteiraLigada() ? (await listarCards(bancoEsteira, { agente: id })).find((c) => c.estado !== 'feito' && c.estado !== 'cancelado') : null;
    if (card) return { card: card.numero };
    const dele = (t) => t.agente === id;
    const respondendo = [...conversasEmCurso.values()].some(dele) || Object.keys(lerPessoas(raiz)).some((p) => [claudeCode, agente, retomada].some((m) => (m?.andamento?.(p) ?? []).some(dele)));
    return respondendo ? { respondendo } : null;
  };
  // Developer pipeline (delivery 1): only exists with the module on at start. Off, nothing changes on the dashboard.
  // In production `banco` is the lazy function (ops/common/database.mjs); the pipeline and its routes expect the object with `consultar`.
  // Personal WhatsApp of the Connections screen (personal-whatsapp.mjs): the person's own, not Revy's WhatsApp channel.
  const autonomia = autonomiaDada ?? naTabela(typeof banco === 'function' ? banco : async () => banco);
  const whatsappPessoal = criarWhatsappPessoal({ raiz, abrirBanco: typeof banco === 'function' ? banco : async () => banco, paraSvg: (t) => QRCode.toString(t, { type: 'svg', margin: 1 }), agora });
  const bancoEsteira = typeof banco === 'function' ? { consultar: async (...a) => (await banco()).consultar(...a) } : banco;
  // An agent's bot, in the owner's private chat (enviarPeloBotDoAgente: only to the registered id, with the agent token). false without bot.
  const peloBotDoAgente = async (pessoa, agente, texto, mais) => {
    const entrada = idDaEntrada(pessoa, agente);
    if (agente === REVY || !contaDaEntrada(raiz, entrada)) return false;
    await enviosDoMotor(raiz, { ambiente: env ?? process.env }).enviarPeloBot({ entrada, chat: lerPessoas(raiz)[pessoa]?.telegram?.id }, texto, mais);
    return true;
  };
  // The card notices go out by the card agent's bot, if it has one (the owner answers the card there); otherwise by the main one.
  // Agent notices (ops/operations/agent-notice.mjs): the same push, bell and Telegram for every agent, with its name and face
  // and each person's "Notify me" (the settings drawer, /api/avisos/me-avisar).
  // Each person's "Notify me" per agent; tests without database inject a fixed level.
  const preferenciasDeAviso = preferenciasInjetadas ?? preferenciasNoBanco(typeof banco === 'function' ? banco : async () => banco);
  const avisoDeAgente = criarAvisoDeAgente({ raiz, push, preferencias: preferenciasDeAviso, agora });
  const avisosDaEsteira = () => criarAvisos({
    enviarAoDono: enviosDoMotor(raiz, { ambiente: env ?? process.env }).enviarAoDono, env: env ?? process.env,
    // Only the plan, question, ready PR or stuck notice changes Telegram's focus (`foco`); the card speech does not.
    enviarPeloAgente: async (card, texto, { foco = false } = {}) => { const foi = await peloBotDoAgente(card.pessoa, card.agente, texto); if (foi && foco) marcarFoco(raiz, card.agente, card.numero, agora()); return foi; },
    cardDe: cardDe(bancoEsteira), ligado: (numero) => cardLigado(raiz, numero),
    // The card events also go to push and bell, like any agent's.
    avisarAgente: avisoDeAgente.avisar, caminhoDe: (card) => caminhoDaTarefa({ raiz, banco: bancoEsteira }, card),
  });
  const esteira = moduloLigado('desenvolvedor', raiz)
    ? (esteiraInjetada ?? criarEsteira({
        raiz, banco: bancoEsteira, claudeCode, ciclo: claudeCode.ciclo, sincronizar, conversas, agora, durante, env: env ?? process.env, home: casaClaude, vagas: claudeCode.vagas ?? null, vez, matarOrfao: matarClaudeOrfao,
        avisos: avisosDaEsteira(),
        // The ready PRs watcher reads CI and comments with the server's gh (ops/pipeline/watchdog.mjs).
        github: criarLeitorGitHub(),
        // Where each card's commit is on the way to production: "It is live" goes out when its deploy ends.
        deploy,
        // The stage steps go to the same record as common conversations (/api/agente/passos).
        registrarPasso: (conversa, evento) => gravarPasso(estadoOpenClaw ?? estadoDoOpenClaw(), conversa, evento, { agora: agora(), segredos: segredosPadrao() }),
      }))
    : null;
  // The "Open the app" of the card on main: runs the app and shows it on another port, with another origin (apps-port.mjs).
  const appsDoPainel = esteira ? ligarApps({ raiz, banco: bancoEsteira, env: env ?? process.env, agora, estadoDe: (c) => claudeCode.ciclo?.estadoDe?.(c), portaDoPainel: () => servidor.address()?.port }) : null;
  const rotasEsteira = esteira ? criarRotasEsteira({ raiz, banco: bancoEsteira, esteira, claudeCode, vez, deploy, env: env ?? process.env, apps: appsDoPainel.apps, sino }) : null;
  const esteiraLigada = () => rotasEsteira !== null && moduloLigado('desenvolvedor', raiz);
  // The Developer chat that creates and follows tasks (on unless esteira.chat is false in the agent config).
  const tarefasDoChat = rotasEsteira ? criarTarefasDoChat({
    raiz, banco: bancoEsteira, rotas: rotasEsteira, agora, env: env ?? process.env, historico: async (pessoa, conversa) => (await conversas.historico?.(pessoa, conversa)) ?? [],
    // The task replies go where the owner spoke about it: Telegram, or only the dashboard.
    aoTocar: (turno, numero) => { try { if (turno.telegram) { marcarFoco(raiz, turno.agente, numero, agora()); ligarCard(raiz, numero, agora()); } else desligarCard(raiz, numero); } catch { /* without the mark, nothing changes */ } },
    // The confirmation goes raw: the text is the model's, and nothing in it becomes link or bold.
    mandarNoTelegram: async (pessoa, agente, partes, codigo, botoes) => peloBotDoAgente(pessoa, agente, [...partes, codigo && tx`Sem os botões, escreva: confirmar ${codigo}`].filter(Boolean).join('\n\n'), { cru: true, botoes }),
  }) : null;
  // `agente`: the conversation's, already checked. Without it, with the chat off or outside the pipeline: nothing, and the turn is the usual.
  const comTarefas = (t) => { const tarefas = tarefasDoChat?.paraOTurno({ ...t, porta: () => servidor.address()?.port }); return tarefas ? { tarefas } : {}; };
  // Prospecting agent: like the pipeline, only exists with the module on at start. One criarBuscas per process (the container
  // queue lives in it); the one recovering interrupted searches is the dashboard start, in iniciar().
  const bancoProspeccao = bancoDaProspeccao(banco);
  const buscasDaProspeccao = moduloLigado('prospeccao', raiz) ? (buscasInjetadas ?? criarBuscas({ banco: bancoProspeccao, raiz, home: casaClaude, agora })) : null;
  // The handoff to the owner (tool passar_ao_dono): push and Telegram, through the agent notice. The bell is the lead's `esperando` notice
  // (prospeccao_avisos, in "Needs you"), which the tool opens; the push says the agent and "Lead N wants to close", without the reason.
  const avisarDaProspeccao = async ({ agente, dono, titulo, texto }) => {
    await avisoDeAgente.avisar({ pessoa: dono ?? null, agente, evento: 'lead', titulo, texto, link: `/prospeccao?agente=${encodeURIComponent(agente)}`,
      // Telegram: by the agent's bot, if it has one (the function already does nothing without bot and never throws).
      // Absolute link when there is a domain (Telegram only makes it clickable with https://); without domain, the relative one.
      telegram: dono ? () => avisarNoTelegram({ raiz, agente, dono, link: `${dominio ? `https://${dominio}` : ''}/prospeccao?agente=${encodeURIComponent(agente)}` }) : null });
  };
  const rotasProspeccao = buscasDaProspeccao ? criarRotasProspeccao({ raiz, banco: bancoProspeccao, buscas: buscasDaProspeccao, agora, avisar: avisarDaProspeccao, sincronizar, pausaSync, paraSvg: (qr) => QRCode.toString(qr, { type: 'svg' }), ...(conexaoInjetada && { conexao: conexaoInjetada }), ...(acordarInjetado && { acordar: acordarInjetado }), ...(printsInjetados && { prints: printsInjetados }) }) : null;
  const prospeccaoLigada = () => rotasProspeccao !== null && moduloLigado('prospeccao', raiz);
  // The owner writes to the Developer's or Prospecting's bot: the gateway hook delivers here (ops/channel/telegram-dashboard.mjs).
  const tokenDoCanal = randomBytes(32).toString('base64url');
  const telegramNoPainel = criarTelegramNoPainel({
    raiz, banco: bancoEsteira, rotasEsteira, claudeCode, conversas, agora, durante, env: env ?? process.env, tarefas: tarefasDoChat,
    enviarPeloAgente: async (agente, texto) => {
      const dono = Object.entries(lerPessoas(raiz)).find(([, p]) => p?.dono === true)?.[0];
      if (!dono || !(await peloBotDoAgente(dono, agente, texto))) throw new Error('bot do agente desligado');
    },
    proporDaFala: (pessoa, agente, fala) => proporRotinaDaFala(raiz, pessoa, agente, fala, agora()),
    pendencias: async (agente, conversa) => (rotasProspeccao ? (await listarPendencias(bancoProspeccao)).filter((p) => p.agente === agente && p.conversa === conversa && ['texto', 'nicho', 'molde'].includes(p.tipo)).length : 0),
  });
  const renovarCanal = () => {
    if (!conferirTelegram || canal.lendo || agora() - canal.quando < 60_000) return;
    canal.lendo = true;
    telegram.estado().then(r => { canal.estado = r; }, () => { canal.estado = undefined; }).finally(() => { canal.quando = agora(); canal.lendo = false; });
  };
  // WhatsApp channel state for Health: the same one-minute keep, and only with the channel active (read on each request).
  // Without the channel active the gateway is not queried.
  const zap = { estado: undefined, quando: -Infinity, lendo: false };
  const renovarZap = () => {
    if (!conferirWhatsapp || zap.lendo || agora() - zap.quando < 60_000 || !whatsappAtivo(raiz)) return;
    zap.lendo = true;
    canalWhatsapp.estado().then(r => { zap.estado = r?.estado; }, () => { zap.estado = undefined; }).finally(() => { zap.quando = agora(); zap.lendo = false; });
  };
  // Connect and disconnect the channel through the screen (Revy's Settings): in the background, one at a time, with undo on each failure.
  const ligacaoWhatsapp = criarLigacaoWhatsapp({ raiz, canal: canalWhatsapp, regenerar: () => regenerar(), reiniciar: () => reiniciar(['gateway'],{raiz}), agora, comando: comandoGateway });
  // Revy's bot changed (connected, swapped or removed): the kept getMe, the Health state and the pairing in progress were for the previous bot.
  const aoMudarTelegram = () => { telegram.esquecer?.(); canal.estado = undefined; canal.quando = -Infinity; cancelarPareamento(raiz); };
  // Accounts connected on Composio: only change when the person asks with the button; never queried on its own.
  // The list stays on disk to survive the dashboard restart.
  // The people module is read on each request: the deploy does not restart the dashboard (moduloLigado in ops/common/client.mjs).
  const pessoasLigado = () => moduloLigado('pessoas', raiz);
  // The screen shows each person by name; without a readable registry, the id.
  const nomeOuId = (id) => { try { return nomeDe(raiz, id); } catch { return id; } };
  // Voice: read on each request, like the people one. Off, the voz routes and voice* files do not exist (the usual 404).
  const vozLigada = () => moduloLigado('voz', raiz);
  // terminal: false in config/cliente.json: no Claude Code in Chat (shell on the dashboard host), unless the desktop
  // app asks for it without shell (claudeSemTerminal; claudeNoChat). The name stayed: it is the Claude Code in Chat gate.
  const terminalLigado = () => claudeNoChat(lerCliente(raiz));
  // Claude Code accounts: read on each request. Off, the limits route does not exist.
  // What My profile shows besides name and photo. `telegram` only when the channel counts for whoever looks (the owner, or the
  // collaborator with several people on Telegram); the id never goes out.
  // Where this request came from, for Google to return there. The port is the dashboard's or, on Docker, the outside one (REVY_PORTA).
  const origemDoGoogle = (pedido) => origemDoPainel({ host: pedido.headers.host, dominio, doTunel: doTunel(pedido), portas: [pedido.socket.localPort, Number((env ?? process.env).REVY_PORTA)] });
  // The linked Google account, or null to link. Without account and without a way to link from here, nothing: the shortcut does not appear.
  const googleDoPerfil = (eu, pedido) => {
    const email = emailDoGoogle(raiz, eu), pode = origemDoGoogle(pedido) && google.config();
    return email || pode ? { google: { email } } : {};
  };
  const perfilExtra = (eu, registro) => ({
    ...(!lerCliente(raiz).ocultar.includes('telegram') && (registro.dono === true || telegramMultipessoaLigado(raiz)) && { telegram: Number.isSafeInteger(registro.telegram?.id) && registro.telegram.id > 0 }),
  });
  const contasClaudeLigado = () => moduloLigado('contasClaude', raiz);
  const contasComposio = criarContasComposio({ raiz, env: env ?? process.env, buscar: buscarContas, buscarMarcas, ligado: pessoasLigado });
  const atualizarContas = contasComposio.atualizar;
  // Login per person (ops/people/password.mjs): user is the slug of the owner profile. While there is no estado/conexoes/senhas.json,
  // the old PAINEL_SENHA applies with the user `dono`, which signs into the single owner's profile (or PAINEL_DONO).
  const senhaAntiga = typeof senha === 'string' && senha.trim() ? digest('dono:' + senha) : null;
  const temSenhas = () => Object.keys(lerSenhas(raiz)).length > 0;
  // In the app and Docker the installation may have no password: one enters with a ticket (ticket.mjs). An unreadable password file is not "no password".
  const supervisor = (env ?? process.env).BRAIN_SUPERVISOR, noDocker = supervisor === 'docker';
  const semSenha = () => !senhaAntiga && !temSenhas();
  // Of one person: whoever created the account with Google signs in without having any password.
  const semSenhaDe = pessoa => { const senhas = lerSenhas(raiz); return Object.keys(senhas).length ? !Object.hasOwn(senhas, pessoa) : !senhaAntiga; };
  const semConta = () => { try { return !senhaAntiga && instalacaoSemConta(raiz); } catch { return false; } };
  if (!['desktop', 'docker'].includes(supervisor) && semSenha()) throw new Error('painel: senha obrigatória');
  const csrf = randomBytes(32).toString('base64url');
  // Dashboard published through Cloudflare Tunnel (Resources/painel-publico.md). cloudflared runs on this machine and
  // talks to the dashboard by 127.0.0.1; only then the visitor's IP comes from CF-Connecting-IP. Without PAINEL_DOMINIO
  // the header is ignored: anyone could send it to escape the IP block.
  const dominio = String((env ?? process.env).PAINEL_DOMINIO ?? '').trim().toLowerCase() || null;
  const doTunel = pedido => Boolean(dominio) && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(pedido.socket.remoteAddress) && typeof pedido.headers['cf-connecting-ip'] === 'string';
  const porHttps = pedido => doTunel(pedido) || pedido.headers['x-forwarded-proto'] === 'https';
  const ipDe = pedido => doTunel(pedido) ? pedido.headers['cf-connecting-ip'].trim().slice(0, 64) : pedido.socket.remoteAddress ?? '';
  const permitida = pedido => origemPermitida(pedido, dominio);
  // Without password or Google, the dashboard only opens on this computer: from outside (domain, tunnel, network IP) no session counts, and only the door is left.
  const deFora = pedido => !ehDesteComputador(pedido, { docker: noDocker });
  // On the person's computer and without account: the first page they open becomes the sign-in one, until they create the account or say "Not now".
  // The demo does not ask: the invented company belongs to nobody.
  const noComputador = supervisor === 'desktop' || (noDocker && !dominio);
  const primeiraVez = () => noComputador && semConta() && (env ?? process.env).REVY_DEMO !== '1' && !existsSync(resolve(raiz, 'config/demo.json')) && !ficouParaDepois(raiz);
  const trancado = pedido => deFora(pedido) && semConta();
  // The ticket and account creation only exist on the installation names (loopback.mjs). Without account, the whole dashboard: there is no password
  // there to hold back an outside site. With account, no: the Tailscale name or a person's proxy is in no configuration.
  const SO_NOS_NOSSOS = ['/entrar/bilhete', '/entrar/criar', COMECAR];
  const hostEstranho = (pedido, caminho) => !ehNomeDaInstalacao(pedido, dominio) && (SO_NOS_NOSSOS.includes(caminho) || (!chegouPorIp(pedido) && semConta()));
  // Learning signals (ops/company/signals.mjs): writing never gets in the way of the reply.
  const sinalizar = sinal => { sinais.registrar(sinal).catch(() => {}); };
  const reformulou = detectorDeReformulacao();
  // The person's Claude cap (config/tetos.json); an unreadable file counts as the default.
  const tetosDe = pessoa => { let t; try { t = lerTetos(raiz); } catch { t = validarTetos({}); } return tetoDe(t, pessoa); };
  const tetoDoClaude = pessoa => tetosDe(pessoa).claudeUsdPorMes;
  // Claude Code signed in (the owner, with Claude in Chat): the "connect a model" becomes "the gateway key is missing".
  const claudeLogado = async () => { try { return terminalLigado() && (await claudeCode.estado({rapido:true}))?.estado === 'logado'; } catch { return false; } };
  // The conversation top notice (agente.aviso and, for whoever only runs on Claude Code, avisoSoClaudeCode). `cc`: the Claude Code login, or null.
  const avisosDoTopo = cc => {
    if (!agente.confereModelo) return {}; // test agent (no .env to check): the notice it gave counts
    const claude = cc?.estado === 'logado', ambiente = env ?? process.env;
    return { aviso: avisoDeModelo(ambiente, { claudeCode: claude }), avisoSoClaudeCode: avisoDeModelo(ambiente, { claudeCode: claude, soClaudeCode: true }) };
  };
  // The model selector of each agent type (ops/agent/model.mjs, seletorDoTipo), with the top notice that applies to it: the
  // screen chooses by the conversation agent's `tipo`, without knowing which engine runs underneath.
  // Only the owner chooses model (the collaborator stays on the gateway default): for them the list comes empty, with the notice.
  const seletoresDoTopo = (cc, dono) => {
    const avisos = avisosDoTopo(cc), seletores = seletoresDosTipos({ env: env ?? process.env, precos: PRECOS, claudeCode: terminalLigado() });
    return Object.fromEntries(Object.entries(seletores).map(([tipo, s]) => [tipo, { ...(dono ? s : { modelos: [], padrao: null }),
      ...('aviso' in avisos && { aviso: TIPOS_SO_CLAUDE_CODE.includes(tipo) ? avisos.avisoSoClaudeCode : avisos.aviso }) }]));
  };
  // The wizard step (/configuracoes?passo=) that removes the model notice: the notice only shows with Claude out, so where the
  // dashboard uses Claude the first step is signing into it; without Claude in Chat, only the DeepSeek key solves it.
  const passoDoAviso = cc => (terminalLigado() && cc?.estado !== 'logado' ? 'claude' : 'deepseek');
  // A turn going through the gateway without any key: the text says what is missing (with Claude signed in, only the gateway key).
  // Claude Code belongs only to the owner: for the collaborator the usual text applies.
  const semGateway = async quem => { let doDono = false; try { doDono = lerPessoas(raiz)[quem]?.dono === true; } catch { /* without pessoas.json */ } return erro(503, conecteUmModelo(env ?? process.env, { claudeCode: doDono && await claudeLogado() })); };
  // The conversation model. Claude has a per-person monthly cap; hit it, or the database cannot check, goes back to the default without
  // Claude and warns. Without another connected model, refuses instead of answering with Claude.
  const escolhaComTeto = async (dados, quem) => {
    if (!provedoresConectados(env ?? process.env).length) throw await semGateway(quem);
    const escolha = escolhaDaConversa(dados, env ?? process.env);
    if (!ehClaude(escolha.modelo)) return { escolha, aviso: null };
    let claudeMes = null;
    try { claudeMes = (await gastos.resumo(quem,{agora:agora()})).claudeMes; } catch { /* database down */ }
    const teto = tetoDoClaude(quem);
    if (claudeMes !== null && claudeMes < teto) return { escolha, aviso: null };
    const reserva = padraoDaConversa(env ?? process.env, { semClaude: true });
    if (claudeMes === null) {
      const motivo = 'Não consegui conferir o gasto do Claude (banco fora do ar).';
      if (!reserva) throw erro(503, motivo);
      return { escolha: reserva, aviso: `${motivo} Esta resposta veio do DeepSeek.` };
    }
    const motivo = `O Claude chegou ao teto de US$ ${teto} deste mês.`;
    if (!reserva) throw erro(429, motivo);
    return { escolha: reserva, aviso: `${motivo} A conversa voltou para o DeepSeek.` };
  };
  // The conversation belongs to whoever wrote it in the database. Not yet written (first message) or with the database down,
  // the person who first used it in this process counts. A conversation's live steps only return to them.
  const donoDaConversa = new Map();
  const daPessoa = async (conversa, pessoa) => {
    let dona = null;
    try { dona = await conversas.donaDe(conversa); } catch { /* database down: this process's map goes on */ }
    if (dona) return dona === pessoa;
    if (!donoDaConversa.has(conversa)) donoDaConversa.set(conversa, pessoa);
    return donoDaConversa.get(conversa) === pessoa;
  };
  // Voice: a reply ready after the call ended goes to the conversation and notifies by push (like /api/agente/mensagem).
  voz.aoEntregar(async ({ pessoa, conversa, texto, erro }) => {
    await conversas.registrar(pessoa, { id: conversa, projeto: null, modelo: null, esforco: null, mensagens: [{ role: 'assistant', texto }] });
    // Failure after the voice hangs up: the notice says what happened, not that there is a ready reply, and asks the owner (passes by default).
    avisoDeAgente.avisar(avisoDaVoz({ pessoa, conversa, erro })).catch(() => {});
  });
  // token -> { pessoa, validade }; pessoa null is the old login. Stays on disk (sessions.mjs) and survives restart.
  const marcaDaSenha = (pessoa) => {
    const senhas = lerSenhas(raiz);
    // Old login (without person): counts for the current PAINEL_SENHA, and ends when the first per-person password is created.
    if (pessoa === null) return Object.keys(senhas).length || !senhaAntiga ? false : sha(`sessao\0${senhaAntiga.toString('hex')}`).slice(0, 16);
    // Only an owner enters the dashboard: whoever stops being one loses the session on the next request. Without the file (git swapping), it cannot be known.
    if (!existsSync(arquivoPessoas(raiz))) return null;
    return lerPessoas(raiz)[pessoa]?.dono === true && sha(`sessao\0${senhas[pessoa] ?? ''}`).slice(0, 16);
  };
  const arquivoDasSessoes = arquivoConexao(raiz, 'sessoes-painel');
  const sessoes = criarSessoes(arquivoDasSessoes, agora, marcaDaSenha);
  const donoDaInstalacao = () => { try { return donoDe(lerPessoas(raiz)) ?? null; } catch { return null; } };
  const inicialDe = nome => lerInicial((env ?? process.env)[nome]);
  const bilhetes = criarBilhetes({ agora, dono: donoDaInstalacao, ninguemEntrou: () => !existsSync(arquivoDasSessoes), ...(noDocker && { ...doRoot, inicial: inicialDe('REVY_BILHETE_INICIAL') }) });
  const codigos = noDocker ? criarCodigos({ agora, ...doRoot, inicial: inicialDe('REVY_CODIGO_INICIAL') }) : null;
  // Whoever loses the session also loses the notices. A database down does not hold the password change.
  const semAvisosDe = async (pessoa) => { try { await push.esquecer(pessoa); } catch (e) { console.error(`Painel: não tirei os aparelhos inscritos no push: ${e?.message ?? e}`); } };
  const limites = criarLimites({ agora });
  function entrar(usuario, tentativa) {
    if (temSenhas()) return { pessoa: quemEntra(raiz, usuario, tentativa) };
    if (senhaAntiga && timingSafeEqual(digest(`${usuario}:${tentativa}`), senhaAntiga)) return { pessoa: null, ok: true };
    return { pessoa: null };
  }

  // The password of whoever already signed in, asked again. On the old login (without estado/conexoes/senhas.json) PAINEL_SENHA applies.
  const senhaDe = (pessoa, tentativa) => (temSenhas() ? quemEntra(raiz, pessoa, tentativa) === pessoa : Boolean(senhaAntiga) && timingSafeEqual(digest(`dono:${tentativa}`), senhaAntiga));

  // The same, with the attempt limit: everything that asks the password of whoever is already inside.
  const senhaConfere = (pessoa, tentativa) => {
    const regra = limites.dentro(pessoa);
    if (limites.cheio(regra)) throw erro(429, 'Muitas tentativas. Aguarde um minuto e tente de novo.');
    const certa = typeof tentativa === 'string' && senhaDe(pessoa, tentativa);
    (certa ? limites.acertou : limites.errou)(regra);
    return certa;
  };
  // Without a password to ask, having just signed in counts, with ticket or Google: whoever copied the cookie of an old session does not pass.
  const exigirRecente = (sessao, pessoa) => {
    if (sessao.bilhete > agora() - RECENTE_MS) return;
    throw Object.assign(erro(403, emailDoGoogle(raiz, pessoa) && google.config() ? 'Por segurança, saia e entre de novo com o Google.' : supervisor === 'desktop' ? 'Por segurança, entre de novo: clique no ícone do Revy Agents perto do relógio e em Abrir no navegador.' : `Por segurança, entre de novo. No terminal: ${COMANDO_ENTRAR}`), { codigo: 'entre-de-novo' });
  };
  // What asks the password of whoever is already inside. For whoever has no password, the one that comes here becomes theirs.
  const provar = (sessao, token, pessoa, tentativa) => {
    if (!semSenhaDe(pessoa)) return senhaConfere(pessoa, tentativa);
    exigirRecente(sessao, pessoa);
    criarSenha(raiz, pessoa, tentativa);
    sessoes.renovar(token, pessoa);
    void semAvisosDe(pessoa);
    return true;
  };
  const google = criarGoogleLogin({ agora, buscar: buscarGoogle, config: () => configDoGoogle(env ?? process.env) });
  const entrada = criarEntrada({
    raiz, publica: PUBLICA, env: env ?? process.env, google, limites, entrar, versao: VERSAO, semConta, bilhetes, codigos, dono: donoDaInstalacao, primeiraVez, noComputador, exigirRecente, paginas: PAGINAS,
    marcaDe: marcaDaSenha, derrubar: pessoa => { sessoes.derrubar(pessoa); void semAvisosDe(pessoa); },
    aparelhos: criarAparelhos({ arquivo: arquivoConexao(raiz, 'aparelhos'), marcaDe: marcaDaSenha }),
    // Over the internet the cookie only travels on https and never goes with a request from another site.
    abrirSessao: (nova, pessoa, seguro, { provou = false } = {}) => {
      sessoes.set(nova, { pessoa, validade: agora() + SESSAO_MS, ...(provou && { bilhete: agora() }) });
      const fim = `Path=/; Max-Age=${SESSAO_MS / 1000}${seguro ? '; Secure' : ''}`;
      return [`${seguro ? COOKIE_HTTPS : COOKIE}=${nova}; HttpOnly; SameSite=Lax; ${fim}`, `${COOKIE_VISTA}=${vistaDe(nova)}; SameSite=Lax; ${fim}`, ...(seguro ? [semSessao(COOKIE, true)] : [])];
    },
  });

  // Only the owner sees the VPS screen. A session without person (old login) counts as the single owner.
  const donoDaSessao = sessao => {
    try { return lerPessoas(raiz)[sessao.pessoa ?? agente.estado(undefined).dono]?.dono === true; } catch { return false; }
  };

  // Open screen streams: session token -> sockets. They drop on /sair, on expiry and if the session stops being the owner's.
  const telasAbertas = new Map();
  const fecharTelas = token => { for (const s of telasAbertas.get(token) ?? []) s.destroy(); telasAbertas.delete(token); };
  const sairDaSessao = token => { sessoes.delete(token); canalWhatsapp.encerrarSessao(token); fecharTelas(token); };
  const varrerTelas = setInterval(() => {
    for (const token of [...telasAbertas.keys()]) { const sessao = sessoes.get(token); if (!(sessao?.validade > agora()) || !donoDaSessao(sessao)) fecharTelas(token); }
  }, periodoVarredura);
  varrerTelas.unref();

  const servidor = createServer(async (pedido, resposta) => {
    proteger(resposta);
    // 180 days of https only, and only for those who already arrived by it (tunnel or Caddy): on the machine the dashboard is http.
    if ((pedido.headers['x-forwarded-proto'] ?? (doTunel(pedido) ? 'https' : 'http')) === 'https') resposta.setHeader('Strict-Transport-Security', 'max-age=15552000');
    const terminar = (status, texto) => {
      resposta.statusCode = statusNaCloudflare(pedido, status);
      // The standard says to refuse in a tab the response with `sandbox` and COOP together (today's Chrome still opens it).
      if (/\bsandbox\b/.test(resposta.getHeader('Content-Security-Policy'))) resposta.removeHeader('Cross-Origin-Opener-Policy');
      // The wrong-address page is plain text, without going through json() which translates.
      if (texto === 'Página não encontrada.') texto = traduzirFrase(idioma(), texto);
      resposta.end(pedido.method === 'HEAD' ? undefined : texto);
    };

    let caminho, consulta;
    try {
      ({ pathname: caminho, search: consulta } = new URL(pedido.url, 'http://localhost'));
    } catch {
      return terminar(400, 'Caminho inválido.');
    }
    if (hostEstranho(pedido, caminho)) return terminar(421, '');
    caminho = ENDERECOS_ANTIGOS[caminho] ?? caminho;

    // A dashboard file. Requested with the current version: stays kept in the browser and goes out compressed (compression.mjs).
    const terminarArquivo = async (conteudo, tipo) => {
      if (caminho === '/sw.js' || !VERSAO.daVersaoAtual(caminho, consulta)) return terminar(200, conteudo);
      resposta.setHeader('Cache-Control', GUARDAR);
      if (!comprimivel(tipo)) return terminar(200, conteudo);
      resposta.setHeader('Vary', 'Accept-Encoding');
      const forma = formaAceita(pedido.headers['accept-encoding']);
      const menor = await comprimir({ endereco: decodeURIComponent(caminho), versao: new URLSearchParams(consulta).get('v'), forma, corpo: conteudo });
      if (menor) resposta.setHeader('Content-Encoding', forma);
      return terminar(200, menor ?? conteudo);
    };
    const json = (status, valor) => { resposta.setHeader('Content-Type', 'application/json; charset=utf-8'); return terminar(status, JSON.stringify(traduzirResposta(idioma(), caminho, valor))); };
    const ir = (status, destino) => { resposta.setHeader('Location', destino); return terminar(status, ''); };
    const leitura = ['GET','HEAD'].includes(pedido.method);
    const token = tokenDaSessao(pedido.headers.cookie, porHttps(pedido));
    const sessaoAtual = sessoes.get(token);
    const aberta = sessaoAtual?.validade > agora() && !trancado(pedido);
    const publico = () => porHttps(pedido);
    const idioma = () => {
      let pessoa = null; try { pessoa = aberta ? idiomaEscolhido(raiz, sessaoAtual.pessoa ?? Object.entries(lerPessoas(raiz)).find(([, p]) => p?.dono === true)?.[0]) : null; } catch { /* without pessoas.json: the cookie counts */ }
      return idiomaDoPedido({ cookie: pedido.headers.cookie, pessoa, instalacao: lerCliente(raiz).idioma });
    };
    try {
      if (caminho === '/entrar' || caminho.startsWith('/entrar/')) {
        const respondeu = await entrada({
          pedido, resposta, caminho, consulta, leitura, aberta, terminar, ir, publico, idioma, permitida: () => permitida(pedido), ip: () => ipDe(pedido), corpo: limite => corpo(pedido, limite),
          json, sessao: sessaoAtual, cookie: nome => cookieSessao(pedido.headers.cookie, nome), origem: () => origemDoGoogle(pedido),
          pessoaDaSessao: () => sessaoAtual.pessoa ?? agente.estado(undefined).dono, deFora: deFora(pedido), nomeNosso: ehNomeDaInstalacao(pedido, dominio),
          fecharSessao: () => { if (sessaoAtual) sairDaSessao(token); },
        });
        if (respondeu) return;
      }
      if (PUBLICOS[caminho] && leitura) {
        resposta.setHeader('Content-Type', PUBLICOS[caminho][1]);
        const conteudo = await readFile(resolve(PUBLICA, PUBLICOS[caminho][0]));
        // The service worker goes out with the `?v=` of the sw-cache.js it loads: change one, the other changes, and the browser updates.
        return await terminarArquivo(caminho === '/sw.js' ? VERSAO.marcar(conteudo.toString('utf8'), caminho) : conteudo, PUBLICOS[caminho][1]);
      }
      // Without session too: the browser fetches it on its own, and the 302 to login became a console warning. It has no data.
      if (caminho === '/especulacao.json' && leitura) {
        resposta.setHeader('Content-Type', 'application/speculationrules+json');
        return terminar(200, ESPECULACAO);
      }
      if (caminho === '/saude' && leitura) {
        resposta.setHeader('Content-Type', 'application/json; charset=utf-8');
        resposta.setHeader('Cache-Control', 'no-store');
        return terminar(200, JSON.stringify({ painel: 'ok', modelo: provedoresConectados(env ?? process.env).length ? 'conectado' : 'conecte um modelo' }));
      }
      // The Telegram bridge (gateway hook, on the same machine): no cookie or CSRF; the channel token counts, only by direct loopback.
      if (caminho === ROTA_CANAL_TELEGRAM) {
        if (pedido.method !== 'POST') return json(405,{erro:'Método não permitido.'});
        const bearer = /^Bearer (\S{1,200})$/.exec(pedido.headers.authorization ?? '')?.[1] ?? '';
        const certo = Buffer.from(tokenDoCanal), dado = Buffer.from(bearer);
        if (!ehLoopbackDireto(pedido) || dado.length !== certo.length || !timingSafeEqual(dado, certo)) return json(403,{erro:'Não permitido.'});
        let dadosCanal;
        try { dadosCanal = JSON.parse(await corpo(pedido, LIMITE_CANAL)); } catch (e) { if (e.status) throw e; throw erro(400,'Envie JSON.'); }
        if (typeof dadosCanal?.entrada !== 'string') throw erro(400,'Pedido inválido.');
        if (dadosCanal.contexto === true) return json(200,await telegramNoPainel.contexto({ entrada: dadosCanal.entrada }));
        if (typeof dadosCanal.texto !== 'string') throw erro(400,'Pedido inválido.');
        const proposta = typeof dadosCanal.proposta?.pedido === 'string' ? { pedido: dadosCanal.proposta.pedido } : null;
        return json(200,await telegramNoPainel.receber({ entrada: dadosCanal.entrada, texto: dadosCanal.texto, proposta }));
      }
      // The Developer chat tools (chat-tasks-api.mjs), by direct loopback: the Claude Code turn token, or the channel one
      // with the conversation key the gateway hook put.
      if (caminho === ROTA_TAREFAS) {
        if (!esteiraLigada()) return json(404,{erro:'Página não encontrada.'});
        if (pedido.method !== 'POST') return json(405,{erro:'Método não permitido.'});
        const bearer = /^Bearer (\S{1,200})$/.exec(pedido.headers.authorization ?? '')?.[1];
        if (!ehLoopbackDireto(pedido) || !bearer) return json(403,{erro:'Não permitido.'});
        let t;
        try { t = JSON.parse(await corpo(pedido, LIMITE_TAREFAS)); } catch (e) { if (e.status) throw e; throw erro(400,'Envie JSON.'); }
        const certo = Buffer.from(tokenDoCanal), dado = Buffer.from(bearer);
        const doCanal = dado.length === certo.length && timingSafeEqual(dado, certo);
        return json(200, doCanal ? await tarefasDoChat.peloGateway({ chave: t?.chave, pessoa: t?.pessoa }, t?.nome, t?.args) : await tarefasDoChat.pelaSessao(bearer, t?.nome, t?.args));
      }
      // The prospecting tools (claude's MCP, on the same machine): no cookie or CSRF; the run token counts, only by direct loopback.
      const rotaTool = ROTA_TOOL.exec(caminho);
      if (rotaTool) {
        if (!prospeccaoLigada()) return json(404,{erro:'Página não encontrada.'});
        if (pedido.method !== 'POST') return json(405,{erro:'Método não permitido.'});
        const bearer = /^Bearer (\S{1,200})$/.exec(pedido.headers.authorization ?? '')?.[1];
        if (!ehLoopbackDireto(pedido) || !bearer) return json(403,{erro:'Não permitido.'});
        let dadosTool;
        try { dadosTool = JSON.parse(await corpo(pedido, LIMITE_TOOL)); } catch (e) { if (e.status) throw e; throw erro(400,'Envie JSON.'); }
        return json(200,await rotasProspeccao.tool(rotaTool[1],bearer,dadosTool));
      }
      // The tools of the open source agent (its MCP, on this machine): the same rules as above, with the token of the round or of the talk.
      const openSourceTool = OPEN_SOURCE_TOOL.exec(caminho);
      if (openSourceTool) {
        if (!servidor.openSource || !moduloLigado('openSource', raiz)) return json(404,{erro:'Página não encontrada.'});
        if (pedido.method !== 'POST') return json(405,{erro:'Método não permitido.'});
        const bearer = /^Bearer (\S{1,200})$/.exec(pedido.headers.authorization ?? '')?.[1];
        if (!ehLoopbackDireto(pedido) || !bearer) return json(403,{erro:'Não permitido.'});
        let body;
        try { body = JSON.parse(await corpo(pedido, OPEN_SOURCE_TOOL_LIMIT)); } catch (e) { if (e.status) throw e; throw erro(400,'Envie JSON.'); }
        try { return json(200,await servidor.openSource[openSourceTool[1] === 'talk' ? 'talkTool' : 'tool'](openSourceTool[2],bearer,body)); }
        catch (e) { return json(e?.status >= 400 && e.status < 600 ? e.status : 500,{erro:e?.status ? e.message : 'the tool failed'}); }
      }
      if (!aberta) return caminho.startsWith('/api/') ? json(401,{erro:'Sessão encerrada. Entre novamente no painel.'}) : ir(302, '/entrar');
      if (leitura && Object.hasOwn(PAGINAS, caminho) && primeiraVez()) { resposta.setHeader('Set-Cookie', cookieDoDestino(caminho, publico())); return ir(302, COMECAR); }
      // An agent image at the address from before the English names: the browser still has it in what it kept of the last visit (stored-conversation.mjs, stored-rail.mjs).
      const imagemAntiga = leitura && /^\/personagens\/([a-z]+)(-rosto)?\.png$/.exec(caminho);
      if (imagemAntiga) return ir(302, `/characters/${imagemAntiga[1]}${imagemAntiga[2] ? '-face' : ''}.png`);
      if (caminho === '/sair') {
        if (pedido.method !== 'POST') { resposta.setHeader('Allow','POST'); return terminar(405, 'Método não permitido.'); }
        if (!permitida(pedido)) return terminar(403, 'Origem não permitida.');
        sairDaSessao(token);
        resposta.setHeader('Set-Cookie', [...(publico() ? [semSessao(COOKIE_HTTPS, true)] : []), semSessao(COOKIE, publico()), `${COOKIE_VISTA}=; SameSite=Lax; Path=/; Max-Age=0`]);
        // What the browser kept of this person (pages and data) goes away with them.
        resposta.setHeader('Clear-Site-Data', '"cache"');
        return ir(303, '/entrar');
      }
      // The current dashboard version (static-version.mjs): the open page compares with its own and offers to reload.
      if (caminho === '/api/versao-painel' && leitura) {
        resposta.setHeader('Cache-Control', 'no-store');
        return json(200, { versao: VERSAO.geral() });
      }
      if (caminho === '/api/tela/estado' && leitura) {
        if (!donoDaSessao(sessaoAtual)) return json(403, { erro: 'Só o dono vê a tela da VPS.' });
        resposta.setHeader('Cache-Control', 'no-store');
        return json(200, { disponivel: await telaVps.disponivel(), senha: senhaDaTela(raiz) });
      }
      // Prospecting WhatsApp: only the connection state and the owner's request. Never conversation.
      if ((caminho === '/api/whatsapp/estado' || caminho === '/api/whatsapp/qr') && leitura) {
        if (!donoDaSessao(sessaoAtual)) return json(403, { erro: 'Só o dono vê o WhatsApp.' });
        resposta.setHeader('Cache-Control', 'no-store');
        try {
          if (caminho === '/api/whatsapp/estado') return json(200, await prospeccao.estado());
          const qr = await prospeccao.qr();
          if (!qr) return json(404, { erro: 'Sem QR agora.' });
          resposta.setHeader('Content-Type', 'image/svg+xml');
          return terminar(200, await QRCode.toString(qr, { type: 'svg' }));
        } catch {
          return json(502, { erro: 'O WhatsApp não respondeu.' });
        }
      }
      if (caminho.startsWith('/tela/')) {
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê a tela da VPS.');
        return await telaVps.http(pedido, resposta, caminho);
      }
      if (/^\/api\/(skills|empresa|agente|claude-code|claude-contas|aprovacoes|fila|telegram|composio|fontes|arquivos|projetos|conversas|push|avisos|sino|rotinas|agentes|esteira|prospeccao|pessoas|perfil|consumo|canal-whatsapp|whatsapp-pessoal|limites|configuracoes|ajustes|banco|monitor)(\/|$)/.test(caminho)) {
        // The owner edits Revy's folder directly: does not go through the queue, but git follows as in approvals.
        // Who is on the dashboard: the session person; the old login (null person) falls to the single owner or PAINEL_DONO.
        const estadoDoAgente = () => agente.estado(sessaoAtual.pessoa ?? undefined);
        // Model and effort belong to the owner: for a collaborator the list goes empty and the choice in the message is ignored (default counts).
        const ehDono = () => lerPessoas(raiz)[sessaoAtual.pessoa ?? estadoDoAgente().dono]?.dono === true;
        // With `agente`: only the owner; the entry comes from the registry, and model and effort are the conversation's (those the browser sent,
        // as on Revy). Without `agente`: null, all as before.
        const motorDaConversa = async (d, quem) => {
          if (d.agente === undefined || d.agente === null) {
            // Without `agente` on a conversation that belongs to an agent: it would run on Revy's entry with that conversation's id.
            let g = null;
            try { g = typeof d.conversa === 'string' ? await conversas.daPessoa?.(d.conversa.toLowerCase(),quem) : null; } catch { /* database down */ }
            if (g?.agente) throw erro(404,'Conversa não encontrada.');
            return null;
          }
          if (!ehDono()) throw erro(403,'Só o dono.');
          const motor = motorDoAgente(raiz,quem,d.agente);
          // Database down: the agent check is skipped on purpose (the same fallback as the owner check), the conversation does not exist to check.
          const gravada = typeof d.conversa === 'string' ? await gravadaDe(d.conversa,quem) : null;
          if (gravada && !mesmoAgente(gravada.agente,motor.agente)) throw erro(404,'Conversa não encontrada.');
          if (typeof d.conversa === 'string') exigirQueContinue(motor.agente,d.conversa.toLowerCase(),gravada);
          return motor;
        };
        const escolhaPermitida = d => ehDono() ? d : {...d,modelo:undefined,esforco:undefined};
        // The commit goes out as the owner, with the message git-sync builds from what changed ("Add Projects/obra/").
        const gravarNoGit = async apenas => {
          try { let s; for (let i = 0; i < 5; i++) { if (i) await new Promise(ok => setTimeout(ok,pausaSync)); s = await sincronizar({raiz,apenas}); if (s.status !== 'ocupado') break; } return s.status; } catch { return 'falhou'; }
        };
        // New agent's first speech: `apresentacao: true` in place of text. The mark leaves BEFORE running (two tabs, one speech) and the
        // request the agent gets is the server's, not the browser's; it does not become an owner message. Returns how to undo, or null.
        const comecarApresentacao = async (d, motor, quem) => {
          if (d.apresentacao !== true) return null;
          if (!motor) throw erro(400,'A apresentação é de um agente.');
          // The conversation needs a valid id and must not exist yet (no messages) before the mark is claimed.
          if (typeof d.conversa !== 'string' || !/^[0-9a-f-]{36}$/i.test(d.conversa)) throw erro(400,'Conversa inválida.');
          let existente = null;
          try { existente = await conversas.daPessoa?.(d.conversa.toLowerCase(),quem); } catch { /* database down: no way to check */ }
          if (existente) throw erro(409,'Essa conversa já começou.');
          if (!reivindicarApresentacao(raiz,motor.agente,agora())) throw erro(409,'Esse agente já se apresentou.');
          try { d.texto = pedidoDeApresentacao(raiz,quem,motor.agente); } catch (e) { devolverApresentacao(raiz,motor.agente); throw e; }
          await gravarNoGit([relativo.agentes]);
          // The mark only leaves when the speech was written (`concluir`); if it fails, `desfazer` reopens at once.
          return Object.assign(() => devolverApresentacao(raiz,motor.agente),{concluir:() => { try { concluirApresentacao(raiz,motor.agente); } catch { /* the mark stays; counts again in 10 min */ } }});
        };
        // Only the dashboard routes know the options and routine blocks: the instruction goes with that message's turn, to every
        // agent, Revy too (equal agents). The routine block only proposes (proporRotinaDaFala): the owner's Create is what creates.
        const paraOAgente = (texto) => typeof texto === 'string' && texto.trim() ? comFormatoDoPainel(texto) : texto; // empty stays empty: the 400 validation sees what the owner sent
        // The routine proposal written in the speech: from the conversation agent, or from Revy (without `agente`) only for the owner, like its propor_cron.
        const proporDaFala = async (quem,motor,fala) => { if (motor || ehDono()) await proporRotinaDaFala(raiz,quem,motor?.agente ?? REVY,fala,agora()); };
        const dono = () => { const e = estadoDoAgente(); if (!e.disponivel) throw erro(503, e.motivo); return e.dono; };
        // Who is on the dashboard (the session person; the old login falls to the single owner) and whether they may touch Composio accounts: only the owner.
        const eu = () => sessaoAtual.pessoa ?? estadoDoAgente().dono;
        // Agent form options: accounts and characters. The model is not the agent's, it is the conversation's.
        const opcoesAgente = async () => opcoesDoAgente({raiz,env:env ?? process.env,pessoa:eu(),claudeCode:terminalLigado()});
        const podeComposio = () => !sessaoAtual.pessoa || ehDono();
        // The two "Improve with AI": conversation default model, cancels if the screen gives up, records the cost and keeps no cache.
        const melhoriaComModelo = async (pedir, { esforco } = {}) => {
          const desistiu = new AbortController();
          resposta.on('close', () => { if (!resposta.writableEnded) desistiu.abort(); });
          const quem = dono(), padrao = padraoDaConversa(env ?? process.env);
          if (!padrao) throw await semGateway(quem);
          const aceita = esforco && MODELOS.find((m) => m.ref === padrao.modelo)?.esforcos.includes(esforco);
          const escolha = aceita ? { ...padrao, esforco } : padrao;
          const r = await noGateway(escolha, () => pedir(escolha, desistiu.signal));
          try { await gastos.registrar({pessoa:quem,conversa:null,modelo:r.modelo ?? escolha.modelo,custo:r.custo ?? 0}); } catch { /* without database: the cost stays out */ }
          resposta.setHeader('Cache-Control','no-store');
          return r;
        };
        if (['GET','HEAD'].includes(pedido.method)) {
          // The link of the conversation "Source:" line: .md file of Revy's folder, under brain__ler rules (podeVer, no traversal).
          if (caminho === '/api/empresa') {
            const alvo = new URL(pedido.url,'http://localhost').searchParams.get('caminho') ?? '';
            let texto;
            try { if (!/\.md$/i.test(alvo)) throw new Error('não é .md'); texto = lerDaEmpresa(raiz,dono(),alvo); } catch (falha) { if (falha.status) throw falha; throw erro(404,'Arquivo não encontrado.'); }
            resposta.setHeader('Content-Type','text/plain; charset=utf-8');
            resposta.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
            return terminar(200,texto);
          }
          // App catalog of the Connections screen: only the owner, like the accounts. The Composio key does not go in here.
          if (caminho === '/api/composio/apps') {
            if (!podeComposio()) return json(403,{erro:'Só o dono.'});
            return json(200,await lerApps({ raiz, agora, buscar: buscarApps, idioma: idioma() }));
          }
          if (caminho === '/api/skills/lista') { resposta.setHeader('Cache-Control','no-store'); return json(200,{skills:resumirSkills(raiz)}); }
          if (caminho === '/api/skills') {
            const skill = new URL(pedido.url,'http://localhost').searchParams.get('skill');
            const arquivos = listarSkill(raiz,skill);
            return json(200,{skill,titulo:tituloDaSkill(arquivos.find(a=>a.nome==='SKILL.md')?.conteudo,skill),arquivos,scripts:estadoDosScripts(raiz,skill),agente:estadoDoAgente(),...(contasClaudeLigado() && (!sessaoAtual.pessoa || ehDono()) && {contasClaude:lerContas(raiz)}),csrf});
          }
          if (caminho === '/api/fontes/retorno') {
            dono();
            const q = new URL(pedido.url,'http://localhost').searchParams;
            try { return ir(302,'/mapa?fonte=' + await fontes.retorno({code:q.get('code'),state:q.get('state')})); } catch { return ir(302,'/mapa?fonte_erro=1'); }
          }
          if (caminho.startsWith('/api/arquivos/')) {
            let nome; try { nome = decodeURIComponent(caminho.slice(14)); } catch { nome = ''; }
            const q = new URL(pedido.url,'http://localhost').searchParams;
            const a = localizarArquivo(raiz,dono(),nome);
            if (!a) return json(404,{erro:'Arquivo não encontrado.'});
            if (q.get('info') === '1') return json(200,{nome:a.nome,bytes:a.bytes,formato:a.formato});
            const aberto = q.get('ver') === '1' && INLINE.has(a.formato);
            resposta.setHeader('Content-Type',FORMATOS[a.formato]);
            resposta.setHeader('Content-Disposition',`${aberto ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
            resposta.setHeader('Content-Security-Policy',aberto ? "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'" : "default-src 'none'; sandbox");
            return terminar(200,await readFile(a.caminho));
          }
          // The Monitor screen (monitor.mjs): what agents did, what failed and the step by step of a reply.
          if (/^\/api\/monitor(\/|$)/.test(caminho)) {
            if (!ehDono()) throw erro(403,'Só o dono.');
            resposta.setHeader('Cache-Control','no-store');
            const r = await monitor({ caminho, q: new URL(pedido.url,'http://localhost').searchParams, raiz, abrirBanco: servidor.abrirBanco, eu: eu(), agora: agora(), estado: estadoDosPassos });
            return json(r.status,r.corpo);
          }
          if (caminho === '/api/rotinas' && rotinasLigado(raiz)) { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); const quando = agora(); const estado = estadoRotinas(raiz,{agora:quando,fila}); const eventos = await estadoEventos(raiz,{fila,agora:quando}); return json(200,{...estado,eventos:[...eventos,...routineRows(raiz)],csrf}); }
          // The scheduled task sheet: the request and destinations do not go in /api/estado, only here, for the signed-in owner.
          if (caminho.startsWith('/api/rotinas/')) {
            dono();
            const cron = lerCrons(raiz).find(c => c.id === decodeURIComponent(caminho.slice(13)));
            if (!cron) throw erro(404,'Rotina não encontrada.');
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{...detalheDaRotina(cron), canal: canalDaRotina(cron, lerPessoas(raiz))});
          }
          // QA screenshot: own branch, binary (the generic GET below answers JSON). Only the owner, module on.
          if (caminho === '/api/esteira/print') {
            if (!esteiraLigada()) return json(404,{erro:'Página não encontrada.'});
            if (!ehDono()) throw erro(403,'Só o dono.');
            const { tipo, dados } = rotasEsteira.print(new URL(pedido.url,'http://localhost').searchParams);
            resposta.setHeader('Content-Type',tipo);
            resposta.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
            resposta.setHeader('X-Content-Type-Options','nosniff');
            resposta.setHeader('Cache-Control','no-store');
            return terminar(200,dados);
          }
          // Card screen (design.html): opaque origin. The sandbox without allow-same-origin isolates from the dashboard with or without iframe, and
          // default-src 'none' covers connect-src: the HTML makes no request. Replaces the dashboard CSP only on this response.
          if (caminho === '/api/esteira/design') {
            if (!esteiraLigada()) return json(404,{erro:'Página não encontrada.'});
            if (!ehDono()) throw erro(403,'Só o dono.');
            const dados = await rotasEsteira.design(new URL(pedido.url,'http://localhost').searchParams);
            resposta.setHeader('Content-Type','text/html; charset=utf-8');
            resposta.setHeader('Content-Security-Policy',CSP_DA_TELA);
            resposta.setHeader('X-Content-Type-Options','nosniff');
            resposta.setHeader('Referrer-Policy','no-referrer');
            resposta.setHeader('Cross-Origin-Resource-Policy','same-origin');
            resposta.setHeader('Cache-Control','no-store');
            return terminar(200,dados);
          }
          // Developer pipeline: only the owner; with the module off the route does not exist.
          if (caminho.startsWith('/api/esteira/')) {
            if (!esteiraLigada()) return json(404,{erro:'Página não encontrada.'});
            if (!ehDono()) throw erro(403,'Só o dono.');
            const corpo = await rotasEsteira.ler(caminho,new URL(pedido.url,'http://localhost').searchParams,{dono:dono(),pessoa:eu()});
            if (corpo === undefined) return json(404,{erro:'Página não encontrada.'});
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{...corpo,csrf});
          }
          // Prospecting agent (leads Board and Search): only the owner; with the module off the route does not exist.
          if (caminho.startsWith('/api/prospeccao/')) {
            if (!prospeccaoLigada()) return json(404,{erro:'Página não encontrada.'});
            if (!ehDono()) throw erro(403,'Só o dono.');
            const corpo = await rotasProspeccao.ler(caminho,new URL(pedido.url,'http://localhost').searchParams);
            if (corpo === undefined) return json(404,{erro:'Página não encontrada.'});
            resposta.setHeader('Cache-Control','no-store');
            // The pairing QR is the only response that is not JSON.
            if (typeof corpo.svg === 'string') { resposta.setHeader('Content-Type','image/svg+xml'); return terminar(200,corpo.svg); }
            // The Preview sample screenshot is PNG.
            if (Buffer.isBuffer(corpo.png)) { resposta.setHeader('Content-Type','image/png'); return terminar(200,corpo.png); }
            return json(200,{...corpo,csrf});
          }
          // Team screen: the owner's agents and each one's accounts. Only the owner.
          if (caminho === '/api/agentes/opcoes') { if (!ehDono()) throw erro(403,'Só o dono.'); validador?.aquecer(); baixarMarcasDosModelos({raiz,env:env ?? process.env,buscar:buscarMarcas}).catch(() => {}); resposta.setHeader('Cache-Control','no-store'); return json(200,{...await opcoesAgente(),csrf}); }
          // This agent's routines for its conversation: pending proposals and already created (only the owner).
          if (caminho === '/api/agentes/rotinas') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); return json(200,await rotinasDoAgente(raiz,eu(),new URL(pedido.url,'http://localhost').searchParams.get('id') ?? '')); }
          // The current step of a create, save or delete (the `pedido` the browser sent on the POST). Only the owner.
          if (caminho === '/api/agentes/andamento') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); return json(200,{etapa:etapaDoPedido(new URL(pedido.url,'http://localhost').searchParams.get('pedido'))}); }
          if (caminho === '/api/agentes') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); const idUm=new URL(pedido.url,'http://localhost').searchParams.get('id'); if (idUm !== null) validador?.aquecer(); const estado=estadoAgentes(raiz,eu(),idUm); estado.agentes=await comAutonomia({raiz,banco:autonomia,agentes:estado.agentes,frase:fraseDaTool,comLista:idUm!==null}); if(idUm===null) estado.agentes=await comUltimas(estado.agentes,()=>conversas.ultimasPorAgente?.(eu())); return json(200,{...estado,csrf}); }
          // Agent Telegram bot: the state (without the token) and the QR of https://t.me/<user>. Only the owner.
          // Revy's (id=revy) is the main bot: the state also brings what is missing for it to answer.
          if (caminho === '/api/agentes/telegram' || caminho === '/api/agentes/telegram/qr' || caminho === '/api/agentes/telegram/parear/qr') {
            if (!ehDono()) throw erro(403,'Só o dono.');
            resposta.setHeader('Cache-Control','no-store');
            // The pairing link QR: only for the session that asked, and only while the code counts.
            if (caminho === '/api/agentes/telegram/parear/qr') {
              const link = linkDoPareamento({raiz,sessao:token,agora});
              if (!link) return json(404,{erro:'Sem pareamento agora.'});
              resposta.setHeader('Content-Type','image/svg+xml');
              return terminar(200,await QRCode.toString(link,{type:'svg'}));
            }
            const id = new URL(pedido.url,'http://localhost').searchParams.get('id');
            if (caminho === '/api/agentes/telegram') return json(200,{...await estadoTelegram({raiz,id,buscar:buscarTelegram,agora:agora()}),csrf});
            const bot = id === 'revy' ? await botDaRevy({raiz,buscar:buscarTelegram,agora:agora()}) : botDaTela(raiz,id);
            if (!bot) return json(404,{erro:'Esse agente não tem bot no Telegram.'});
            resposta.setHeader('Content-Type','image/svg+xml');
            return terminar(200,await QRCode.toString(bot.link,{type:'svg'}));
          }
          // Personal WhatsApp: the state and QR of whoever is on screen, only the owner's own.
          if (caminho === '/api/whatsapp-pessoal') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); return json(200,{...await whatsappPessoal.estado(eu()),csrf}); }
          // People screen: role, mark and exceptions (config/pessoas.json) and the database use record. Only the owner.
          if (caminho === '/api/pessoas') { dono(); resposta.setHeader('Cache-Control','no-store'); return json(200,{...estadoPessoas(raiz,agora(),env ?? process.env),csrf}); }
          if (caminho === '/api/pessoas/uso') {
            dono();
            const pessoa = pessoaValida(raiz,new URL(pedido.url,'http://localhost').searchParams.get('pessoa'));
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{uso:await uso.listar({pessoa,limite:50})});
          }
          // What a collaborator with "act without approval" confirmed alone: the owner only reads (deciding refuses the owner on these requests).
          if (caminho === '/api/pessoas/pedidos') {
            dono();
            const pessoa = pessoaValida(raiz,new URL(pedido.url,'http://localhost').searchParams.get('pessoa'));
            resposta.setHeader('Cache-Control','no-store');
            if (lerPessoas(raiz)[pessoa]?.dono === true) return json(200,{pedidos:[]});
            let pedidos;
            try { pedidos = await confirmadosSemDono(aprovacoes,pessoa,agora()); } catch { throw erro(503,'O registro de pedidos não está disponível agora.'); }
            return json(200,{pedidos});
          }
          // My profile: who is in the session (the old login falls to the owner). Any person's photo counts for the avatar.
          if (caminho === '/api/perfil') {
            const eu = sessaoAtual.pessoa ?? estadoDoAgente().dono;
            if (!eu) throw erro(503,'Nenhum dono cadastrado em config/pessoas.json.');
            const registro = lerPessoas(raiz)[eu] ?? {};
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{...lerPerfil(raiz,eu),...preferenciasDe(raiz,eu),idioma:idioma(),...(ehDono() && {fuso:fusoDe(raiz)}),papel:registro.dono === true ? 'dono' : 'colaborador',...perfilExtra(eu,registro),temSenha:Object.hasOwn(lerSenhas(raiz),eu),...(semSenhaDe(eu) && {semSenha:true}),...(ehDono() && googleDoPerfil(eu,pedido)),minSenha:MIN_SENHA,...(contasClaudeLigado() && ehDono() && {contasClaude:{padrao:lerContas(raiz).padrao,contas:await claudeCode.contas()}}),...(vozLigada() && ehDono() && {voz:{ajustes:lerVozDoCliente(raiz) ?? normalizarVoz(AJUSTES_PADRAO),opcoes:opcoesDaVoz(),falta:voz.estado().falta}}),csrf});
          }
          // "Your week": only the conversations of who is in the session, and only of agents the person still uses.
          if (caminho === '/api/perfil/semana') {
            const eu = sessaoAtual.pessoa ?? estadoDoAgente().dono;
            if (!eu) throw erro(503,'Nenhum dono cadastrado em config/pessoas.json.');
            let linhas;
            try { linhas = await conversas.semana(eu,agora() - 7 * 864e5); } catch { throw erro(503,'A semana não está disponível agora.'); }
            const registro = lerAgentes(raiz), meus = new Set(['revy',...agentesDaPessoa(lerPessoas(raiz)[eu],registro)]);
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{agentes:linhas.filter(l => meus.has(l.agente) && registro[l.agente]).map(l => ({ id:l.agente, nome:registro[l.agente].nome, personagem:registro[l.agente].personagem, conversas:l.conversas, ultima:l.ultima }))});
          }
          // What the agent knows about the owner (USER.md, MEMORY.md): only the owner reads.
          if (caminho === '/api/perfil/memoria') {
            if (!ehDono()) throw erro(403,'Só o dono vê o que guardo sobre ele.');
            // Memory and the conversation drawer save "Learns with you" and the agent instructions.
            validador?.aquecer();
            resposta.setHeader('Cache-Control','no-store');
            return json(200,listarMemoria(raiz,sessaoAtual.pessoa ?? estadoDoAgente().dono));
          }
          if (caminho === '/api/perfil/foto') {
            const f = fotoDe(raiz,new URL(pedido.url,'http://localhost').searchParams.get('pessoa') ?? '');
            if (!f) return json(404,{erro:'Sem foto.'});
            resposta.setHeader('Content-Type',f.tipo);
            resposta.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
            return terminar(200,await readFile(f.caminho));
          }
          // `nomes`: the screen shows each person by name, not id (estadoProjetos keeps the earlier format).
          if (caminho === '/api/projetos') {
            const e = await estadoProjetos(raiz,{memoria:memoriaProjetosLigada(raiz) && ehDono(),hoje:hojeEmSaoPaulo(agora())});
            return json(200,{...e,nomes:Object.fromEntries((e.pessoas ?? []).map(id=>[id,nomeOuId(id)])),...(contasClaudeLigado() && (!sessaoAtual.pessoa || ehDono()) && {contasClaude:lerContas(raiz)}),csrf});
          }
          if (caminho === '/api/projetos/colheita') return json(200,{...colheitaDe(raiz),csrf});
          if (caminho === '/api/projetos/acesso') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); return json(200,{...estadoDoAcesso(raiz),csrf}); }
          if (caminho.startsWith('/api/projetos/')) {
            const [slug, sub, ...nomeParte] = caminho.slice(14).split('/');
            if (!sub) return json(200,{...projetoDe(raiz,slug),csrf});
            // Project memory (piece 5): only with memoriaProjetosLigada, read on each request. Off, falls to today's file 404.
            if (sub === 'memoria' && !nomeParte.length && memoriaProjetosLigada(raiz)) {
              if (!ehDono()) throw erro(403,'Só o dono.');
              resposta.setHeader('Cache-Control','no-store');
              return json(200,{...await memoriaDe(raiz,slug,hojeEmSaoPaulo(agora())),csrf});
            }
            if (sub === 'conversas' && !nomeParte.length) {
              projetoDe(raiz,slug);
              resposta.setHeader('Cache-Control','no-store');
              return json(200,{conversas:await conversas.doProjeto(dono(),slug)});
            }
            if (sub === 'rotinas') return json(200,{rotinas:rotinasDe(raiz,slug),csrf});
            if (sub === 'imagem' && !nomeParte.length) {
              const im = imagemDoProjeto(raiz,slug);
              if (!im) return json(404,{erro:'Imagem não encontrada.'});
              resposta.setHeader('Content-Type',im.tipo);
              resposta.setHeader('Cache-Control','private, no-cache');
              resposta.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
              return terminar(200,await readFile(im.caminho));
            }
            let nome; try { nome = decodeURIComponent(nomeParte.join('/')); } catch { nome = ''; }
            const a = sub === 'arquivo' && arquivoDeConhecimento(raiz,slug,nome);
            if (!a) return json(404,{erro:'Arquivo não encontrado.'});
            const aberto = new URL(pedido.url,'http://localhost').searchParams.get('ver') === '1' && INLINE.has(a.formato);
            resposta.setHeader('Content-Type',FORMATOS[a.formato] ?? 'application/octet-stream');
            resposta.setHeader('Content-Disposition',`${aberto ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nome)}`);
            resposta.setHeader('Content-Security-Policy',aberto ? "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'self'" : "default-src 'none'; sandbox");
            return terminar(200,await readFile(a.caminho));
          }
          // Turn steps (ops/agent/steps.mjs): the browser asks from time to time since byte `desde`.
          if (caminho === '/api/agente/passos') {
            const quem = dono();
            const q = new URL(pedido.url,'http://localhost').searchParams, conversa = q.get('conversa');
            if (!/^[0-9a-f-]{36}$/i.test(conversa ?? '')) return json(400,{erro:'Conversa inválida.'});
            if (!(await daPessoa(conversa.toLowerCase(), quem))) return json(404,{erro:'Conversa não encontrada.'});
            resposta.setHeader('Cache-Control','no-store');
            // `desde=turno`: the running turn since the start (a conversation reopened after an F5 redraws what already happened).
            // `agora`: the server time, the same as the events' `t`. The first read goes with the send: with it the screen knows
            // how long the turn waited until the `inicio` (the gateway CLI starting, the repo prepared) and the Trace shows that wait.
            if (q.get('desde') === 'turno') return json(200,{...lerTurnoAtual(estadoOpenClaw ?? estadoDoOpenClaw(),conversa),agora:agora()});
            return json(200,{...lerPassos(estadoOpenClaw ?? estadoDoOpenClaw(),conversa,Number(q.get('desde') ?? -1)),agora:agora()});
          }
          // The finished turns of the conversation, for the Trace of a reply written without steps (routine, pipeline stage, Prospecting).
          // Without the thought or tool output, except that of the failed step, cut at the end (fimDaSaida): it is what
          // explains the failure in the Trace. The output already comes masked from the engine (registrarPasso).
          if (caminho === '/api/agente/turnos') {
            const quem = dono();
            const conversa = new URL(pedido.url,'http://localhost').searchParams.get('conversa');
            if (!/^[0-9a-f-]{36}$/i.test(conversa ?? '')) return json(400,{erro:'Conversa inválida.'});
            if (!(await daPessoa(conversa.toLowerCase(), quem))) return json(404,{erro:'Conversa não encontrada.'});
            // Telegram/WhatsApp conversation: the steps stay in the gateway session, which the copied reply keeps (ops/channel/history.mjs).
            // Only counts the session whose conversation id, rebuilt here, is this person's conversation: another's session cannot be read.
            const q = new URL(pedido.url,'http://localhost').searchParams, sessaoDoCanal = q.get('sessao');
            let arquivo = conversa;
            if (sessaoDoCanal !== null) {
              const trecho = Number(q.get('trecho') ?? 0), canal = q.get('canal');
              if (!/^[\w.:-]{1,120}$/.test(sessaoDoCanal) || !Number.isSafeInteger(trecho) || trecho < 0 || !['telegram','whatsapp'].includes(canal) || idDaConversa(quem, sessaoDoCanal, trecho, canal) !== conversa.toLowerCase()) return json(404,{erro:'Conversa não encontrada.'});
              arquivo = sessaoDoCanal;
            }
            resposta.setHeader('Cache-Control','no-store');
            // Only the step has tool output: on `modelo` and `resumo`, `saida` are the output tokens and stay (removing them
            // from all made the stage Trace add only the input outside the cache: "Tokens 32" in a 1.1 mi turn).
            const leve = (e) => {
              if (e.tipo === 'pensamento' || e.tipo === 'parcial') return null;
              if (e.tipo !== 'passo') return e;
              const { saida, ...resto } = e;
              return e.ok === false && typeof saida === 'string' && saida.trim() ? { ...resto, saida: fimDaSaida(saida) } : resto;
            };
            return json(200,{ turnos: lerTurnos(estadoOpenClaw ?? estadoDoOpenClaw(),arquivo).map((t) => ({ ...t, eventos: t.eventos.map(leve).filter(Boolean) })) });
          }
          // Approval requests of this conversation (ops/approval/approval.mjs): the card asks the state on opening and while waiting.
          if (caminho === '/api/aprovacoes') {
            const quem = dono(), conversa = new URL(pedido.url,'http://localhost').searchParams.get('conversa');
            if (!/^[0-9a-f-]{36}$/i.test(conversa ?? '')) return json(400,{erro:'Conversa inválida.'});
            // Telegram conversation: the request keeps the OpenClaw session, not this conversation id; its window counts.
            let janela = null;
            try { janela = await conversas.janelaDoZap(quem,conversa.toLowerCase()); } catch { /* database down: treats as a dashboard conversation */ }
            if (janela) return json(200,{aprovacoes:daConversaDoZap(await todasDoAgente(aprovacoes,quem),quem,janela).map(publica)});
            // The request stays on the conversation agent entry (`pessoa--agente`; Revy is the person itself): the stored agent counts, never the browser's.
            let entrada = quem;
            try { const gravada = await conversas.daPessoa?.(conversa.toLowerCase(),quem); if (gravada?.agente) entrada = idDaEntrada(quem,gravada.agente); } catch { /* database down: treats as Revy */ }
            return json(200,{aprovacoes:(await daSessao(aprovacoes,conversa,agora())).filter(r => r.agente === entrada).map(publica)});
          }
          // The bell: what waits for the owner's "yes" in any conversation.
          // pessoaNome/aprovadorNome: a collaborator request shows people by name, not id.
          if (caminho === '/api/aprovacoes/pendentes') return json(200,{aprovacoes:(await pendentesDaPessoa(aprovacoes,dono(),agora())).map(publicaComReview).map(a=>a.aprovador?{...a,pessoaNome:nomeOuId(a.pessoa),aprovadorNome:nomeOuId(a.aprovador)}:a)});
          // Session person history (ops/company/conversations.mjs), dashboard and Telegram. Database down becomes 503 with the fixed sentence.
          if (caminho === '/api/conversas') {
            // ?agente=<id>: only that agent's conversations (Revy includes the old ones, without agent). Only the owner talks to agents.
            const busca = new URL(pedido.url,'http://localhost').searchParams, agente = busca.get('agente'), umaId = busca.get('id');
            // ?id=<conversation>: the person's conversation with its agent (the page opens ?abrir= without knowing whose it is).
            if (umaId !== null) {
              const gravada = await conversas.daPessoa?.(umaId.toLowerCase(),dono());
              if (!gravada) return json(404,{erro:'Conversa não encontrada.'});
              // Conversation with tasks: they and the notices already come ready (the same as /api/esteira/conversa, which the screen rereads).
              const comChat = ehDono() && gravada.agente && esteiraLigada() && chatLigado(raiz, gravada.agente);
              const doChat = comChat ? traduzirResposta(idioma(), '/api/esteira/conversa', await rotasEsteira.ler('/api/esteira/conversa',new URLSearchParams({conversa:umaId}),{dono:dono()})) : null;
              return json(200,{conversa:{id:gravada.id ?? umaId.toLowerCase(),...(ehDono() && gravada.agente && {agente:gravada.agente}),...doChat}});
            }
            if (!agente) return json(200,{conversas:await conversas.listar(dono())});
            const quem = dono(); if (!ehDono()) throw erro(403,'Só o dono.');
            // With the tasks chat, a task's own conversation born in it is not an item; `com`: the one the page has open comes anyway.
            return json(200,{conversas:await conversas.listar(quem,{agente,...(esteiraLigada() && chatLigado(raiz,agente) && {semTarefas:true,com:busca.get('com')})})});
          }
          // Turns the agent is still answering: whoever returns to the page redraws the question and bubble.
          if (caminho === '/api/agente/andamento') {
            resposta.setHeader('Cache-Control','no-store');
            const vivos = [...agente.andamento(sessaoAtual.pessoa ?? undefined),...(ehDono() ? claudeCode.andamento(dono()).map(a => ({...a,claudeCode:true})) : [])];
            // A turn the previous dashboard left midway and this start is resuming: stays in progress for the page that returned.
            let retomando = [];
            try { const ja = new Set(vivos.map(a => a.conversa)); retomando = retomada.andamento(dono()).filter(a => !ja.has(a.conversa)); } catch { /* without owner: nothing to resume */ }
            return json(200,{andamento:[...vivos,...retomando],falhas:[...(agente.falhas?.(sessaoAtual.pessoa ?? undefined) ?? []),...(ehDono() ? claudeCode.falhas?.(dono()) ?? [] : [])]}); }
          if (caminho === '/api/claude-code/estado') {
            if (!terminalLigado()) return json(404,{erro:'Página não encontrada.'});
            if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
            resposta.setHeader('Cache-Control','no-store');
            // ?conversa=<id>: adds the conversation browser (the Chat paints the selector).
            const conversa = new URL(pedido.url,'http://localhost').searchParams.get('conversa');
            // With the accounts on, adds the list (login and use of each) and the default, for the Conversation selector.
            const base = {...(await claudeCode.estado()),...(contasClaudeLigado() && {contas:await claudeCode.contas(),padrao:lerContas(raiz).padrao})};
            if (!conversa) return json(200,base);
            if (!(await daPessoa(conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
            return json(200,{...base,navegador:claudeCode.navegador(conversa),navegadores:await claudeCode.listarNavegadores()});
          }
          // The VAPID public key, for the browser to subscribe to push.
          // Routine, reminder and alert results: what the bell shows besides approval requests.
          // How much is left of the subscriptions (Claude and OpenCode Go), for the trail limit card. ?atualizar=1 rereads OpenCode.
          // Settings (the wizard and bell notice): what is missing of the four required. Only the owner; no secret,
          // only whether it is connected. `sessao` changes on each login: a notice dismissed in the bell returns on the next login if something still misses.
          // GitHub is two accesses to the same account: the Developer's `gh` and the agents' Composio GitHub account
          // (setup-model.mjs, partesDoGithub). Both go out together here and in /api/configuracoes/github (the GitHub app
          // in Connections), so the person sees the same state in both places. No token: only whether it is connected and the account name.
          const composioLigada = () => {
            const ambiente = env ?? process.env;
            let integracoes = {};
            try { integracoes = lerIntegracoes(raiz); } catch { /* unreadable: Composio counts as off */ }
            return Boolean(ambiente.COMPOSIO_MCP_URL && ambiente.COMPOSIO_MCP_TOKEN && integracoes.composio && integracoes.composio.ativa !== false);
          };
          const githubJunto = async () => {
            const dev = await loginGithub.estado().catch(() => ({gh:false,logado:false,conta:null}));
            let c = null;
            try { c = contasComposio.vistas(eu()).find(x => x.toolkit === 'github') ?? null; } catch { /* unreadable registry: counts as not connected */ }
            return {...dev,agentes:{ligado:Boolean(c),conta:c?.conta || null}};
          };
          // The "database is down" strip (database-notice.mjs). Outside /saude, which Docker and the installer read without waiting for the database.
          if (caminho === '/api/banco') {
            resposta.setHeader('Cache-Control','no-store');
            const estado = await estadoDoBanco(servidor.abrirBanco);
            return json(200,{banco:estado,...(estado === 'fora' && ehDono() && (env ?? process.env).BRAIN_SUPERVISOR === 'docker' && {comando:'docker compose up -d'})});
          }
          if (caminho === '/api/configuracoes/github') {
            if (!ehDono()) throw erro(403,'Só o dono.');
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{github:await githubJunto(),composio:{ligada:composioLigada()}});
          }
          if (caminho === '/api/configuracoes') {
            if (!ehDono()) throw erro(403,'Só o dono.');
            resposta.setHeader('Cache-Control','no-store');
            const ambiente = env ?? process.env, claudeLigado = Boolean(terminalLigado());
            const [cc, contas, github] = await Promise.all([
              claudeLigado ? claudeCode.estado({rapido:true}).catch(() => null) : null,
              claudeLigado && contasClaudeLigado() ? claudeCode.contas().catch(() => null) : null,
              githubJunto(),
            ]);
            const logado = cc?.estado === 'logado' || Boolean(contas?.some(c => c.estado === 'logado'));
            return json(200,{
              claude:{disponivel:claudeLigado,logado,dica:logado ? null : cc?.dica ?? null,contas:contas ? contas.map(c => ({nome:c.nome,estado:c.estado,...(c.nunca && {nunca:true}),uso:Number.isFinite(c.limites?.janelas?.cincoHoras?.uso) ? c.limites.janelas.cincoHoras.uso : null})) : null},
              deepseek:{via:provedorConectado('opencode-go',ambiente) ? 'opencode-go' : provedorConectado('deepseek',ambiente) ? 'deepseek' : null},
              composio:{ligada:composioLigada()},
              github,
              desktop:ambiente.BRAIN_SUPERVISOR === 'desktop',
              sessao:sha(`painel-config\0${token}`).slice(0,16),
              csrf,
            });
          }
          if (caminho === '/api/limites') { if (!ehDono()) throw erro(403,'Só o dono vê os limites.'); resposta.setHeader('Cache-Control','no-store'); return json(200,await limitesProvedores.ler({atualizar:new URL(pedido.url,'http://localhost').searchParams.get('atualizar') === '1',claudeLigado:Boolean(terminalLigado())})); }
          if (caminho === '/api/avisos') { if (!ehDono()) throw erro(403,'Só o dono vê os avisos.'); resposta.setHeader('Cache-Control','no-store'); return json(200,lerAvisos(raiz)); }
          // What the owner removed from the bell (only hides; deciding stays where the item lives). Applies on every device.
          if (caminho === '/api/sino/dispensados') { if (!ehDono()) throw erro(403,'Só o dono.'); resposta.setHeader('Cache-Control','no-store'); let dispensados; try { dispensados = await sino.listar(eu()); } catch { throw erro(503,'O registro do sino não está disponível agora.'); } return json(200,{dispensados}); }
          if (caminho === '/api/push') { dono(); return json(200,{chave:push.chavePublica()}); }
          // Settings: the agents with the owner's "Notify me" who asks. For a collaborator it goes empty.
          if (caminho === '/api/ajustes') { resposta.setHeader('Cache-Control','no-store'); return json(200,{...await dadosDosAjustes({raiz,dono:ehDono() ? dono() : null,preferenciasDeAviso,estado:estadoOpenClaw ?? estadoDoOpenClaw()}),versao:VERSAO.geral().slice(0,7),csrf}); }
          if (caminho === '/api/avisos/me-avisar') {
            const id = new URL(pedido.url,'http://localhost').searchParams.get('agente') || 'revy';
            if (!idValido(id) || !Object.hasOwn(lerAgentes(raiz), id)) throw erro(404,'Esse agente não existe mais.');
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{agente:id,nivel:await preferenciasDeAviso.ler(dono(),id),niveis:NIVEIS_DE_AVISO});
          }
          // The desktop app (Electron does not get Web Push) fetches here the notices that went out after the last it showed.
          if (caminho === '/api/push/avisos') { const quem = dono(); resposta.setHeader('Cache-Control','no-store'); return json(200,await push.avisosDesde(quem,new URL(pedido.url,'http://localhost').searchParams.get('desde'),{agora:agora()})); }
          // `modelos`: what the conversation selector offers (only with the provider key), and the default.
          // `donoNome`: the screen says "Ana's agent", not the profile id.
          if (caminho === '/api/agente') { const cc = ehDono() && terminalLigado() ? await claudeCode.estado({rapido:true}) : null; return json(200,{tela:(q=>contextoDaTela(raiz,{de:q.get('de'),skill:q.get('skill'),pessoa:q.get('pessoa'),projeto:q.get('projeto')}))(new URL(pedido.url,'http://localhost').searchParams),agente:(e=>(a=>({...a,...(ehDono() && (a.aviso || a.avisoSoClaudeCode) && {avisoPasso:passoDoAviso(cc)})}))({...e,...(e.dono && {donoNome:nomeOuId(e.dono)}),...avisosDoTopo(cc)}))(estadoDoAgente()),exemplos:exemplosDaPessoa(raiz,{dono:Boolean(estadoDoAgente().dono),semente:Math.floor(Number(agora())/864e5)+(sessaoAtual.pessoa ?? '').length}),audio:audio.ligado(),guardarSkill:moduloLigado('guardarSkill',raiz),modelos:ehDono() ? opcoesDaConversa(env ?? process.env,PRECOS,{claudeCode:terminalLigado()}) : [],seletores:seletoresDoTopo(cc,ehDono()),claudeCode:cc && contasClaudeLigado() ? {...cc,contasLigadas:true} : cc,padrao:padraoDaConversa(env ?? process.env),preferencias:(eu=>eu?preferenciasDe(raiz,eu):{tecnico:false,escolhas:{}})(sessaoAtual.pessoa ?? estadoDoAgente().dono),...(vozLigada() && ehDono() && {voz:{...voz.estado(),...voz.limites()}}),csrf}); }
          // The week's harvest (ops/company/harvest.mjs), the same list that goes to the owner by Telegram.
          if (caminho === '/api/fila/colheita') {
            dono();
            const c = await colherTudo(raiz,{agora:agora(),sinais,pendentes:() => pendentes(raiz)});
            return json(200,{texto:formatar(c),itens:c.candidatos.length});
          }
          // Only the owner sees the Telegram channel: does the bot answer? when did the last notice go out?
          if (caminho === '/api/telegram') { if (!ehDono()) throw erro(403,'Só o dono vê o Telegram.'); return json(200,await telegram.estado()); }
          // An agent's WhatsApp channel (`?agente=`, without it Revy): with its WhatsApp out of the gateway the QR gives 404.
          // The state and connect progress answer also when off: it is through them that the agent screen connects the channel.
          // A pipeline or prospecting agent gives 404 (agenteDoZap): the screen hides the panel.
          if (caminho === '/api/canal-whatsapp' || caminho === '/api/canal-whatsapp/andamento' || (whatsappLigado(raiz) && caminho === '/api/canal-whatsapp/qr')) {
            if (!ehDono()) throw erro(403,'Só o dono vê o canal WhatsApp.');
            resposta.setHeader('Cache-Control','no-store');
            const { agente, conta } = agenteDoZap(raiz, new URL(pedido.url,'http://localhost').searchParams.get('agente') ?? undefined);
            if (caminho === '/api/canal-whatsapp/andamento') return json(200,ligacaoWhatsapp.andamento(agente));
            const ligado = whatsappDoAgente(raiz, agente);
            if (caminho === '/api/canal-whatsapp') return json(200,{...(ligado ? await canalWhatsapp.estado({ conta }) : {estado:'desligado',...TEXTOS_ZAP.desligado}),numero:numeroDoDono(raiz),csrf});
            const png = ligado ? canalWhatsapp.qr(token, conta) : null;
            if (!png) return json(404,{erro:'Sem código agora.'});
            resposta.setHeader('Content-Type','image/png');
            return terminar(200,png);
          }
          // Skills proposed in a dashboard conversation (guardarSkill module). Only those of the conversation owner person: the session alone is not enough
          // (the MCP does not tie session to conversation). The owner person and the installation owner see; another person gets 404. State that changes: outside LEITURAS.
          if (caminho === '/api/fila/skills') {
            if (!moduloLigado('guardarSkill',raiz)) return json(404,{erro:'Página não encontrada.'});
            resposta.setHeader('Cache-Control','no-store');
            const conversa = new URL(pedido.url,'http://localhost').searchParams.get('conversa');
            if (!/^[0-9a-f-]{36}$/i.test(conversa ?? '')) throw erro(400,'Conversa inválida.');
            const quem = eu(), id = conversa.toLowerCase();
            // Owner stored in the database; not yet stored, or with the database down, only the person themself counts (never another's).
            let dona = null;
            try { dona = await conversas.donaDe(id); } catch { /* database down */ }
            dona ??= quem;
            if (dona !== quem && !ehDono()) return json(404,{erro:'Conversa não encontrada.'});
            const lista = await filaDe(raiz).daConversa({sessao:id});
            return json(200,{skills:lista.filter(p => p.pessoa === dona).map(p => ({id:p.id,nome:p.nome,quando:p.quando,conteudo:p.conteudo,estado:p.estado,criado:Date.parse(p.criadaEm),podeAprovar:ehDono() && p.estado === 'pendente'}))});
          }
          if (caminho === '/api/fila') {
            if (!ehDono()) throw erro(403,'Só o dono vê a fila.');
            const donoAtual = estadoDoAgente().dono;
            const lista = (await pendentes(raiz)).map(p => {
              if (p.tipo !== 'edicao') return p;
              try { const atual = lerDaEmpresa(raiz,donoAtual,p.caminho); return {...p,atual,mudou:sha(atual) !== p.base}; }
              catch { return {...p,atual:null,mudou:true}; }
            });
            let agentes = {};
            try { agentes = lerAgentes(raiz); } catch { /* unreadable registry: the card shows the agent id */ }
            // The time in words goes in both modes; `personalizado` tells the screen the raw cron goes in the tip.
            const comHorario = lista.map(p => { if (p.tipo !== 'cron') return p; if (p.gatilho) return {...p,evento:linhasDoEvento(p,agentes),executorTipo:executorDe(p).tipo}; const quandoTexto = descreverHorario(p.horario); return {...p,quandoTexto,...(p.agente && p.agente !== 'revy' && {agenteNome:agentes[p.agente]?.nome ?? p.agente}),...(quandoTexto === HORARIO_PERSONALIZADO && {personalizado:true})}; });
            if (!filaMultipessoa(raiz)) return json(200,{pendentes:comHorario});
            return json(200,{pendentes:comHorario,multipessoa:true});
          }
        }
        const rotas = ['/api/conversas/salvar','/api/conversas/ocultar','/api/conversas/renomear','/api/avisos/lidos','/api/sino/dispensar','/api/sino/desfazer','/api/push/inscrever','/api/push/presenca','/api/avisos/me-avisar','/api/skills/salvar',...(contasClaudeLigado() ? ['/api/skills/conta'] : []),'/api/agente/mensagem','/api/agente/no-meio','/api/agente/cancelar','/api/claude-code/mensagem','/api/claude-code/no-meio','/api/claude-code/na-frente','/api/claude-code/resumir','/api/claude-code/cancelar','/api/claude-code/navegador',...(terminalLigado() ? ['/api/limites/atualizar','/api/limites/menu'] : []),...(contasClaudeLigado() ? ['/api/claude-contas/limites','/api/claude-contas/adicionar','/api/claude-contas/codigo','/api/claude-contas/esperar','/api/claude-contas/renomear','/api/claude-contas/remover'] : []),'/api/agente/resumir','/api/agente/audio','/api/aprovacoes/decidir','/api/arquivos/enviar','/api/fila/aprovar','/api/fila/recusar','/api/canal-whatsapp/ligar','/api/canal-whatsapp/desconectar',...(whatsappLigado(raiz) ? ['/api/canal-whatsapp/conectar','/api/canal-whatsapp/esperar'] : []),'/api/composio/atualizar','/api/composio/ligar','/api/configuracoes/chave','/api/configuracoes/github/entrar','/api/configuracoes/github/esperar',...(pessoasLigado() ? ['/api/composio/adicionar','/api/composio/renomear','/api/composio/dona'] : []),'/api/fontes/buscar','/api/fontes/entrar','/api/fontes/token','/api/fontes/navegador','/api/fontes/ferramentas','/api/fontes/confirmar','/api/fontes/descartar','/api/fontes/remover',...(coletaFontesLigada(raiz) ? ['/api/fontes/coletar'] : []),'/api/projetos/acesso','/api/projetos/acesso/projeto','/api/projetos/criar','/api/projetos/importar','/api/projetos/salvar','/api/projetos/remover','/api/projetos/arquivo','/api/projetos/remover-arquivo','/api/projetos/imagem','/api/projetos/remover-imagem',...(memoriaProjetosLigada(raiz) ? ['/api/projetos/fato','/api/projetos/fato-acao'] : []),'/api/projetos/melhorar','/api/rotinas/liberar','/api/rotinas/remover',...(rotinasLigado(raiz) ? ['/api/rotinas/ligar','/api/rotinas/horario'] : []),'/api/skills/remover','/api/skills/revogar-script','/api/pessoas/salvar','/api/pessoas/adicionar','/api/pessoas/agentes','/api/agentes/melhorar','/api/agentes/criar','/api/agentes/salvar','/api/agentes/parte','/api/agentes/autonomia','/api/agentes/aprende','/api/agentes/cor','/api/agentes/apagar',...(openSourceOn(raiz) ? ['/api/agentes/github-key','/api/agentes/github-key/remove'] : []),'/api/agentes/telegram/conectar','/api/agentes/telegram/desconectar','/api/agentes/telegram/parear','/api/agentes/telegram/parear/esperar','/api/pessoas/timesheet',...(telegramMultipessoaLigado(raiz) ? ['/api/pessoas/telegram'] : []),'/api/consumo/liberar','/api/ajustes/skill','/api/ajustes/silencio','/api/ajustes/limite','/api/perfil/salvar','/api/perfil/preferencias','/api/perfil/fuso','/api/perfil/foto','/api/perfil/remover-foto','/api/perfil/senha','/api/perfil/google','/api/perfil/google-desligar','/api/perfil/memoria/ensinar','/api/perfil/memoria/editar','/api/perfil/memoria/esquecer',...(esteiraLigada() ? ROTAS_POST_ESTEIRA : []),...(prospeccaoLigada() && ehRotaPostProspeccao(caminho) ? [caminho] : [])];
        // Voice: the five routes only exist with the module on; off, they fall to the unknown route 404.
        if (vozLigada()) rotas.push(...ROTAS_VOZ);
        if (vozLigada()) rotas.push(ROTA_VOZ_PERFIL);
        rotas.push(...ROTAS_POST_WHATSAPP_PESSOAL);
        if (!rotas.includes(caminho) || (caminho.startsWith('/api/claude-code/') && !terminalLigado())) return json(404,{erro:'Página não encontrada.'});
        if (pedido.method !== 'POST') return json(405,{erro:'Método não permitido.'});
        if (typeof pedido.headers['x-painel-csrf'] !== 'string' || !timingSafeEqual(digest(pedido.headers['x-painel-csrf']),digest(csrf))) return json(403,{erro:'Reabra a página para continuar.',codigo:'csrf'});
        if (!permitida(pedido)) return json(403,{erro:'Origem não permitida.'});
        if (pedido.headers['content-type']?.split(';')[0] !== 'application/json') return json(400,{erro:'Envie JSON.'});
        // The audio comes in base64 inside JSON: only this route accepts a large body.
        const texto = await corpo(pedido, caminho === '/api/agente/audio' ? LIMITE_CORPO_AUDIO : caminho === '/api/arquivos/enviar' ? Math.ceil(MAX_ANEXO*4/3)+4096 : caminho === '/api/projetos/arquivo' ? LIMITE_ARQUIVO_PROJETO : caminho === '/api/projetos/imagem' ? LIMITE_IMAGEM_PROJETO : caminho === '/api/perfil/foto' ? LIMITE_FOTO : caminho === '/api/conversas/salvar' ? LIMITE_CONVERSA : 262144);
        let dados;
        try {dados=JSON.parse(texto);} catch {throw erro(400,'JSON inválido.');}
        if (!dados || typeof dados!=='object' || Array.isArray(dados)) throw erro(400,'Pedido inválido.');
        if (caminho.startsWith('/api/agente/voz/')) {
          // Voice belongs to the owner. Each call is of the person who opened it (the voice checks); the conversation is checked on start.
          if (!ehDono()) throw erro(403,'Só o dono usa a voz.');
          const quem = dono();
          resposta.setHeader('Cache-Control','no-store');
          const acao = caminho.slice(16);
          if (acao === 'iniciar') {
            const conversa = typeof dados.conversa === 'string' ? dados.conversa.toLowerCase() : '';
            if (!/^[0-9a-f-]{36}$/.test(conversa)) return json(400,{erro:'Conversa inválida.'});
            if (!(await daPessoa(conversa, quem))) return json(404,{erro:'Conversa não encontrada.'});
            // The voice speaks in Revy's session: in an agent conversation it would fall on the wrong entry.
            let dela = null;
            try { dela = await conversas.daPessoa?.(conversa,quem); } catch { /* database down */ }
            if (dela?.agente) return json(409,{erro:'A voz ainda não fala com este agente.'});
            // The browser may give up during the catalog bell; then the server stops and does not create the session.
            const parar = new AbortController();
            resposta.on('close',() => { if (!resposta.writableEnded) parar.abort(); });
            // `inicio` is the server time: the browser counts the call time from it.
            const r = await voz.iniciar({pessoa:quem,conversa,sinal:parar.signal});
            // While the call exists the deploy waits (up to the server cap), as it waits for a running turn.
            if (typeof voz.fim === 'function') Promise.resolve(durante(() => voz.fim({ pessoa: quem, chamada: r.chamada }))).catch(() => {});
            return json(200,{...r,inicio:agora()});
          }
          if (acao === 'contexto') return json(200,await voz.contexto({pessoa:quem,chamada:dados.chamada,camada:dados.camada}));
          if (acao === 'ferramenta') {
            // The browser gave up waiting (interrupted, hung up): only the voice wait stops, the agent goes on.
            const parar = new AbortController();
            resposta.on('close',() => { if (!resposta.writableEnded) parar.abort(); });
            const r = await durante(() => voz.ferramenta({pessoa:quem,chamada:dados.chamada,id:dados.id,nome:dados.nome,args:dados.args,sinal:parar.signal}));
            return json(200,r);
          }
          if (acao === 'fala') {
            const r = await voz.fala({pessoa:quem,chamada:dados.chamada,entryId:dados.entryId,role:dados.role,texto:dados.texto});
            if (!r.repetida) {
              try { await conversas.registrar(quem,{id:r.conversa,projeto:null,modelo:null,esforco:null,mensagens:[{role:dados.role,texto:dados.texto.trim(),voz:true}]}); } catch (e) { if (!e?.status) console.error(`Painel: a fala da voz não foi gravada pelo servidor: ${e?.message ?? e}`); }
            }
            return json(200,{ok:true});
          }
          if (acao === 'encerrar') return json(200,await voz.encerrar({pessoa:quem,chamada:dados.chamada}));
        }
        // The browser token only counts with the config generated again and the gateway up again: does both now, like
        // Composio. If the restart failed: `reiniciar: true`, and the screen says it takes effect when the agent restarts.
        const religarNavegador = () => naFila(raiz, async () => {
          try { await regenerar(); await reiniciar(['gateway'],{raiz}); return { reiniciar: false }; }
          catch { return { reiniciar: true }; }
        });
        if (caminho.startsWith('/api/fontes/')) {
          if (!podeComposio()) throw erro(403,'Só o dono.');
          const quem = dono();
          const acao = caminho.slice(12);
          if (acao === 'entrar') {
            const retorno = enderecoDeRetorno({ host: pedido.headers.host, dominio, doTunel: doTunel(pedido) });
            if (!retorno) throw erro(400, dominio ? `Abra o painel por ${dominio} ou por localhost.` : 'Abra o painel por localhost ou 127.0.0.1.');
            return json(200,await fontes.entrar(dados,retorno,idioma()));
          }
          if (acao === 'remover' && pessoasLigado() && dados.tipo === 'composio') {
            // Connected, the account is a single one, by id, and only among those this person sees.
            if (typeof dados.conta !== 'string') throw erro(400,'Diga qual conta remover.');
            const r = await fontes.remover(dados, contasComposio.vistas(eu()), quem);
            contasComposio.esquecer(r.conta);
            return json(200, r);
          }
          if (acao === 'remover') {
            // Disconnected, removing is per app. A per-account request does not become removal of the whole app.
            if (dados.conta !== undefined) throw erro(400,'Remover uma conta só vale com o módulo de pessoas ligado.');
            const r = await fontes.remover(dados, contasComposio.vistas(), quem);
            if (r.tipo === 'navegador') return json(200, { ...r, ...(await religarNavegador()) });
            if (dados.tipo === 'composio') contasComposio.estado.lista = salvarContas(raiz, contasComposio.estado.lista.filter(c => c.toolkit !== r.id));
            return json(200, r);
          }
          if (acao === 'navegador') { const r = await fontes.guardarNavegador(dados, quem); return json(200, { ...r, ...(await religarNavegador()) }); }
          // Fact collection (piece 5): only with coletaFontesLigada; the account read is the one chosen in coleta-fontes.json, and only if it belongs to a company owner.
          if (acao === 'coletar') {
            if (typeof dados.id !== 'string' || !Object.hasOwn(FONTES_COLETA, dados.id)) throw erro(400,'Fonte desconhecida.');
            if (typeof dados.ligada !== 'boolean') throw erro(400,'Pedido inválido.');
            if (dados.ligada) {
              const lista = contasComposio.vistas(eu()), chave = lerChaves(raiz)[dados.id];
              if (!contaDaColeta(dados.id,chave,lista)) throw erro(400,'Falta escolher a conta da Empresa que a coleta lê.');
              if (!coletaDisponivel(dados.id,lista,chave)) throw erro(400,'Reconecte esta fonte primeiro.');
            }
            const { mexidos } = gravarChave(raiz,dados.id,dados.ligada,hojeEmSaoPaulo(agora()));
            return json(200,{ ligada: dados.ligada, ligadaEm: lerChaves(raiz)[dados.id].ligadaEm, commit: await gravarNoGit(mexidos) });
          }
          return json(200,await ({buscar:fontes.procurar,token:fontes.guardarToken,ferramentas:fontes.ferramentas,confirmar:fontes.confirmar,descartar:fontes.descartar,remover:fontes.remover})[acao](dados));
        }
        // "Improve with AI": a new disposable session on the conversation default model; writes no conversation.
        // The text returns for the person to accept or discard; nothing is saved here.
        if (caminho === '/api/projetos/melhorar') {
          const r = await melhoriaComModelo((escolha,sinal) => agente.melhorar({texto:dados.texto,escolha,sinal,pessoa:sessaoAtual.pessoa ?? undefined}));
          return json(200,{texto:r.texto});
        }
        // Who sees each project: once stored, the rule applies on the next call. The commit talks to the remote and goes on without holding the response;
        // what it does not carry, the timer commits.
        if (caminho === '/api/projetos/acesso' || caminho === '/api/projetos/acesso/projeto') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const quando = agora(), { arquivo, ...r } = mudarAcesso(raiz,dados,{doProjeto:caminho.endsWith('/projeto')});
          if (arquivo) quemPerdeuProjeto(quando);
          if (arquivo) gravarNoGit([arquivo]).then(c => { if (c === 'falhou') console.error('Painel: o commit de quem vê os projetos falhou; o timer tenta de novo.'); });
          return json(200,r);
        }
        if (caminho.startsWith('/api/projetos/')) {
          if (['fato','fato-acao'].includes(caminho.slice(14)) && !ehDono()) throw erro(403,'Só o dono.');
          // The project default account is the owner's Claude Code: a non-owner, or the module off, does not touch it.
          if (dados && typeof dados === 'object' && 'contaClaude' in dados && !(contasClaudeLigado() && (!sessaoAtual.pessoa || ehDono()))) delete dados.contaClaude;
          const quando = agora(), r = acaoProjeto(raiz,caminho.slice(14),dados,hojeEmSaoPaulo(quando));
          if (r.mexidos.includes(ARQUIVO_PROJETOS_AGENTES)) quemPerdeuProjeto(quando);
          const commit = await gravarNoGit(r.mexidos), { mexidos, ...resto } = r;
          return json(200,{...resto,commit});
        }
        // The open source agent's row on Routines: its switch changes the agent's state, and config/crons.json is never touched.
        if (caminho === '/api/rotinas/ligar' && typeof dados.id === 'string' && dados.id.startsWith(ROW_PREFIX)) {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const id = dados.id.slice(ROW_PREFIX.length), state = stateOfSwitch(raiz,id,dados.ligada);
          const { mexidos } = await aplicarAgente({ raiz, acao: 'parte', id, dados: { openSource: { state } }, regenerar, agora: agora(), env: env ?? process.env, pessoa: eu() });
          return json(200,{rotina:routineRows(raiz).find((r) => r.id === dados.id),commit:await gravarNoGit(mexidos)});
        }
        if (caminho === '/api/rotinas/ligar' || caminho === '/api/rotinas/horario') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const quando = agora(), r = acaoRotina(raiz,caminho.slice(13),dados,{agora:quando});
          let rotina = r.rotina;
          const cron = caminho === '/api/rotinas/ligar' && rotina ? lerCrons(raiz).find((c) => c.id === rotina.id) : null;
          if (cron && ehDeEvento(cron)) {
            try {
              const atual = (await estadoEventos(raiz,{fila,agora:quando})).find((e) => e.id === rotina.id);
              if (atual) rotina = atual;
            } catch { /* without the queue, returns the basic event; the next screen read completes it */ }
          }
          return json(200,{rotina,commit:await gravarNoGit(r.mexidos)});
        }
        // The dashboard "Release" button: removes the "yes" from the risky action after five approved runs.
        if (caminho === '/api/rotinas/liberar') {
          const por = dono(), pessoas = lerPessoas(raiz);
          try { liberarArriscada(raiz,String(dados.id ?? ''),String(dados.tool ?? ''),{por,ehDono:p => pessoas[p]?.dono === true}); }
          catch (falha) { throw erro(409, falha.message); }
          return json(200,{commit:await gravarNoGit([relativo.crons])});
        }
        // The agent config follows on the next timer round (ops/operations/timer.mjs, permissoes step).
        if (caminho.startsWith('/api/perfil/')) {
          const eu = sessaoAtual.pessoa ?? estadoDoAgente().dono;
          if (!eu) throw erro(503,'Nenhum dono cadastrado em config/pessoas.json.');
          // The voice style: only the owner, closed list; applies from the next call.
          if (caminho === ROTA_VOZ_PERFIL) {
            if (!ehDono()) throw erro(403,'Só o dono ajusta a voz.');
            const ajustes = validarVoz(dados);
            return json(200,{ajustes,commit:await gravarNoGit([gravarVozNoCliente(raiz,ajustes)])});
          }
          if (caminho.startsWith('/api/perfil/memoria/')) {
            if (!ehDono()) throw erro(403,'Só o dono mexe no que guardo sobre ele.');
            const acao = caminho.slice(20), feito = acao === 'ensinar' ? ensinarMemoria(raiz,dados,hojeEmSaoPaulo(agora())) : acao === 'editar' ? editarMemoria(raiz,dados,eu) : esquecerMemoria(raiz,dados,eu);
            return json(200,{commit:await gravarNoGit(feito.mexidos),...(feito.item && {item:feito.item})});
          }
          // The time zone is one, for the whole household: routine, reminder and written time. `soSeVazio`: the page filling the new installation.
          if (caminho === '/api/perfil/fuso') {
            if (!ehDono()) throw erro(403,'Só o dono muda o fuso horário.');
            if (dados?.soSeVazio === true && !semFusoEscolhido(raiz)) return json(200,{fuso:fusoDe(raiz)});
            const commit = await gravarNoGit([gravarFuso(raiz,dados?.fuso)]);
            return json(200,{fuso:fusoDe(raiz),commit});
          }
          if (caminho === '/api/perfil/preferencias') {
            const salvas = salvarPreferencias(raiz,eu,dados);
            if (dados?.idioma !== undefined) resposta.setHeader('Set-Cookie',cookieDoIdioma(dados.idioma,publico()));
            return json(200,salvas);
          }
          if (caminho === '/api/perfil/salvar') return json(200,salvarNome(raiz,eu,dados.nome));
          if (caminho === '/api/perfil/foto') return json(200,definirFoto(raiz,eu,base64(dados.base64,MAX_FOTO)));
          if (caminho === '/api/perfil/remover-foto') return json(200,removerFoto(raiz,eu));
          // Google is one more door key: connecting and disconnecting ask the password, like changing it. Whoever has no password connects right after
          // signing in, and to disconnect creates one: without it nobody else would get in.
          if (caminho === '/api/perfil/google' || caminho === '/api/perfil/google-desligar') {
            if (!ehDono()) throw erro(403,'Só o dono.');
            if (caminho === '/api/perfil/google-desligar') {
              if (!emailDoGoogle(raiz,eu)) throw erro(400,'O Google já está desligado.');
              if (!provar(sessaoAtual,token,eu,dados.senha)) throw erro(400,'A senha atual não confere.');
              tirarGoogle(raiz,eu); sessoes.derrubar(eu,token); await semAvisosDe(eu);
              return json(200,{google:null,...googleDoPerfil(eu,pedido),usuario:usuarioDaPessoa(raiz,eu)});
            }
            const origem = origemDoGoogle(pedido);
            if (!origem) throw erro(400, dominio ? `Abra o painel por ${dominio} ou por localhost.` : 'Abra o painel por localhost ou 127.0.0.1.');
            if (!google.config()) throw erro(400,'O login com Google não está ligado neste painel.');
            if (semSenhaDe(eu)) exigirRecente(sessaoAtual,eu);
            else if (!senhaConfere(eu,dados.senha)) throw erro(400,'A senha atual não confere.');
            const { cookie, ...ida } = comecarALigar({ google, origem, pessoa: eu, marca: marcaDaSenha(eu), publico: publico(), idioma: idioma(), app: pedidoDoApp({ porta: dados.app_porta, prova: dados.app_prova }) });
            if (cookie) resposta.setHeader('Set-Cookie', cookie);
            return json(200,ida);
          }
          // Changing the password asks the current one; the first of an installation without password has no current one. On the old login, after the change the user
          // becomes the person's.
          if (semSenhaDe(eu)) { provar(sessaoAtual,token,eu,dados.nova); return json(200,{ok:true,usuario:usuarioDaPessoa(raiz,eu)}); }
          if (!senhaConfere(eu,String(dados.atual ?? ''))) throw erro(400,'A senha atual não confere.');
          try { definirSenha(raiz,eu,String(dados.nova ?? '')); } catch (e) { throw erro(400,e.message.replace(/^a senha/,'A senha nova')); }
          sessoes.renovar(token,eu);
          await semAvisosDe(eu);
          return json(200,{ok:true,usuario:usuarioDaPessoa(raiz,eu)});
        }
        // Release more in Consumption: only the owner. "hoje" counts until midnight; "teto" changes the day cap for good.
        // Who uses each skill: only the owner (applies on both engines, ops/skills/who-uses.mjs).
        if (caminho === '/api/ajustes/skill') { dono(); const arquivo = gravarQuemUsa(raiz,dados); return json(200,{ok:true,commit:await gravarNoGit([arquivo])}); }
        // Notice quiet hours: that of who asks (push is the owner's).
        if (caminho === '/api/ajustes/silencio') { const arquivo = gravarSilencio(raiz,dono(),dados); return json(200,{ok:true,commit:await gravarNoGit([arquivo])}); }
        // An agent's daily spend limit: only the owner.
        if (caminho === '/api/ajustes/limite') { dono(); gravarLimite(raiz,dados); return json(200,{limites:await limitesDosAgentes({raiz,agentes:agentesDoRegistro(raiz),estado:estadoOpenClaw ?? estadoDoOpenClaw()}),commit:await gravarNoGit([relativo.tetos])}); }
        if (caminho === '/api/consumo/liberar') {
          dono(); const pessoa = pessoaValida(raiz,dados.pessoa);
          let teto; try { teto = liberarMais(raiz,pessoa,{modo:dados.modo,usd:Number(dados.usd)},agora()); } catch (e) { throw erro(400,'Valor inválido: use um número entre 0,01 e 1000.'); }
          return json(200,{teto,commit:await gravarNoGit([relativo.tetos])});
        }
        if (caminho === '/api/pessoas/adicionar') { dono(); const r = adicionarPessoa(raiz,dados,agora()); return json(200,{...r,commit:await gravarNoGit(r.mexidos)}); }
        // A person's Telegram id (piece 4): only with telegramMultipessoa, read on each request; only the owner; the id does not go back to the screen.
        if (caminho === '/api/pessoas/telegram') { dono(); if (!ehDono()) throw erro(403,'Só o dono.'); const r = await definirTelegramPelaTela(raiz,dados,{regenerar,agora:agora()}); return json(200,{...r,commit:await gravarNoGit(r.mexidos)}); }
        if (caminho === '/api/pessoas/timesheet') {
          dono();
          const r = await definirTimesheet({raiz,pessoa:dados.pessoa,usuario:dados.usuario,id:dados.id,tokenId:dados.tokenId,token:dados.token,timesheetAcoes:dados.timesheetAcoes,regenerar,env:env ?? process.env,reiniciar:() => reiniciar(['gateway'],{raiz})});
          return json(200,{pessoa:r.pessoa,...(r.aviso && {aviso:r.aviso}),commit:await gravarNoGit([relativo.pessoas])});
        }
        if (caminho === '/api/pessoas/salvar') { dono(); const era = lerPessoas(raiz)[dados.pessoa]?.dono === true, r = salvarPessoa(raiz,dados,agora()); if (era && lerPessoas(raiz)[dados.pessoa]?.dono !== true) await semAvisosDe(dados.pessoa); return json(200,{...r,commit:await gravarNoGit([relativo.pessoas])}); }
        if (caminho === '/api/pessoas/agentes') {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          const { mexidos, ...r } = await salvarAgentesDaPessoa({ raiz, pessoa: dados.pessoa, agentes: dados.agentes, regenerar, agora: agora() });
          return json(200,{ ...r, commit: await gravarNoGit(mexidos) });
        }
        if (caminho.startsWith('/api/esteira/')) {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          const r = await rotasEsteira.escrever(caminho,dados,{dono:dono(),pedinte:{host:pedido.headers.host,local:!deFora(pedido),vale:() => { const s = sessoes.get(token); return s?.validade > agora() && donoDaSessao(s); }}});
          // The owner wrote to the card through the dashboard: their replies stay on the dashboard, no longer go to Telegram.
          if (r === undefined) return json(404,{erro:'Página não encontrada.'});
          const tocado = caminho === '/api/esteira/confirmacao' ? (r.sim ? r.numero : null) : caminho.startsWith('/api/esteira/app/') ? null : dados?.numero;
          if (Number.isSafeInteger(tocado)) { try { desligarCard(raiz, tocado); } catch { /* without the mark, nothing changes */ } }
          return json(200,r);
        }
        if (caminho.startsWith('/api/prospeccao/')) {
          if (!ehDono()) throw erro(403,'Só o dono.');
          return json(200,await rotasProspeccao.escrever(caminho,dados,{dono:dono()}));
        }
        // Agent Telegram bot: the token goes only to .env and does not come back in the response; the commit takes only config/agentes.json.
        if (caminho === '/api/agentes/telegram/conectar' || caminho === '/api/agentes/telegram/desconectar') {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          const gateway = { raiz, id: dados.id, regenerar, reiniciar: () => reiniciar(['gateway'],{raiz}), env: env ?? process.env, aoMudar: aoMudarTelegram };
          const { mexidos, ...r } = caminho.endsWith('/conectar') ? await conectarTelegram({ ...gateway, token: dados.token, buscar: buscarTelegram }) : await desconectarTelegram(gateway);
          // Revy only touches .env (outside git): no file to commit, no git-sync (an empty list would take everything).
          return json(200,{ ...r, ...(mexidos.length && { commit: await gravarNoGit(mexidos) }) });
        }
        // Pairing the owner's account through an agent's bot (Revy's or any other): the code belongs to the session that asked (a long
        // wait, the screen calls again).
        if (caminho === '/api/agentes/telegram/parear' || caminho === '/api/agentes/telegram/parear/esperar') {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          resposta.setHeader('Cache-Control','no-store');
          if (typeof dados.id !== 'string' || !dados.id) throw erro(400,'Agente inválido.');
          if (caminho.endsWith('/parear')) return json(200,await iniciarPareamento({raiz,sessao:token,buscar:buscarTelegram,agora,agente:dados.id}));
          const parar = new AbortController();
          resposta.once('close',() => parar.abort());
          const { mexidos, ...r } = await esperarPareamento({ raiz, sessao: token, agente: dados.id, buscar: buscarTelegram, agora, sinal: parar.signal, esperaMs: esperaPareamentoMs, regenerar, reiniciar: () => reiniciar(['gateway'],{raiz}), env: env ?? process.env, aoMudar: aoMudarTelegram });
          return json(200,{ ...r, ...(mexidos?.length && { commit: await gravarNoGit(mexidos) }) });
        }
        // Conversation color (chat settings drawer): only the screen uses it, so it writes and commits without going through the gateway.
        if (caminho === '/api/agentes/cor') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const r = definirCor(raiz, dados.id, dados.cor ?? null);
          return json(200,{ id: r.id, cor: r.agente.cor ?? null, commit: await gravarNoGit([r.arquivo]) });
        }
        // "Acts on its own" (turning on asks the password of who asks, with the same attempt limit as login) and undoing "Always allow". Lives in the database, outside git, and applies on the next action: the
        // engines ask on each call. One agent per request.
        if (caminho === '/api/agentes/autonomia') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const quem = { raiz, banco: autonomia, por: eu(), id: dados.id };
          const conferirSenha = () => provar(sessaoAtual,token,eu(),dados.senha);
          return json(200,{ ...(dados.tirar !== undefined ? await tirarSempre({...quem,nome:dados.tirar}) : await mudarAutonomia({...quem,autonomia:dados.autonomia,conferirSenha})), commit: false });
        }
        // "Improve with AI" of "Who it is": returns the suggestion and writes nothing.
        if (caminho === '/api/agentes/melhorar') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          // The person waits on screen: low effort when the model accepts it.
          const r = await melhoriaComModelo((escolha,sinal) => agente.melhorarAgente({nome:dados.nome,faz:dados.faz,instrucoes:dados.instrucoes,ajuste:dados.ajuste,anterior:dados.anterior,escolha,sinal,pessoa:sessaoAtual.pessoa ?? undefined}), {esforco:'low'});
          return json(200,{faz:r.faz,instrucoes:r.instrucoes});
        }
        // The GitHub key of an open source agent. The token is read here and nowhere else; the answers only say if there is one.
        if (caminho === '/api/agentes/github-key') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          // In the queue of agent changes: the repository can't change while the key is being proven for it.
          const r = await naFila(raiz, () => saveAgentKey(raiz, dados.id, dados.token, buscarGithub, ownersLogin));
          return json(200,{ ...r, openSource: blockForScreen(raiz, dados.id, openSourceBlock(raiz, dados.id)) });
        }
        if (caminho === '/api/agentes/github-key/remove') {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          const before = await naFila(raiz, () => removeAgentKey(raiz, dados.id));
          if (before.state === 'working') {
            const { mexidos } = await aplicarAgente({ raiz, acao: 'parte', id: dados.id, dados: { openSource: { state: 'rehearsal' } }, regenerar, agora: agora(), env: env ?? process.env, pessoa: eu() });
            await gravarNoGit(mexidos);
          }
          return json(200,{ connected: false, openSource: blockForScreen(raiz, dados.id, openSourceBlock(raiz, dados.id)) });
        }
        if (caminho === '/api/agentes/criar' || caminho === '/api/agentes/salvar' || caminho === '/api/agentes/parte' || caminho === '/api/agentes/aprende' || caminho === '/api/agentes/apagar') {
          if (!ehDono()) throw erro(403,'Só o dono.'); dono();
          const { mexidos, ...r } = await aplicarAgente({ raiz, acao: caminho.slice(13), id: dados.id, dados: dados.dados, regenerar, reiniciar: () => reiniciar(['gateway'],{raiz}), agora: agora(), env: env ?? process.env, pessoa: eu(), trabalho: trabalhoDoAgente, usados: () => conversas.agentes?.(), pedido: dados.pedido, gravar: gravarNoGit });
          // What it did alone leaves along. Database down: rows that remain do not apply to another agent (autonomy-database.mjs, `nascido`).
          if (caminho === '/api/agentes/apagar') await autonomia.apagar(dados.id,eu()).catch(e => console.error(`Painel: a autonomia do agente apagado não saiu do banco: ${e?.message ?? e}`));
          const proposta = caminho === '/api/agentes/criar' && dados.modelo ? await proporRotinaDoModelo({ raiz, pessoa: eu(), agente: r.id, modelo: dados.modelo, agora: agora() }) : null;
          // The AI chosen in New agent is that of its conversation, for this person: the same preference the chat selector stores.
          if (caminho === '/api/agentes/criar' && dados.escolha) { try { salvarPreferencias(raiz,eu(),{escolha:{...dados.escolha,agente:r.id}}); } catch (e) { console.warn(`agente ${r.id}: a escolha da IA não foi guardada: ${e.message}`); } }
          return json(200,proposta ? { ...r, proposta } : r);
        }
        if (caminho === '/api/conversas/salvar') { const quem = dono(); if (dados.agente && !ehDono()) throw erro(403,'Só o dono.');
          // The conversation does not pass to a project its agent does not see; one already its own stays stored.
          if (dados.agente && typeof dados.projeto === 'string' && !agenteVe(raiz,dados.agente,dados.projeto) && (await gravadaDe(dados.id,quem))?.projeto !== dados.projeto) throw erro(400,'Projeto inválido.');
          return json(200,await conversas.salvar(quem,dados)); }
        if (caminho === '/api/avisos/lidos') { if (!ehDono()) throw erro(403,'Só o dono vê os avisos.'); marcarLidos(raiz); return json(200,{ok:true}); }
        if (caminho === '/api/sino/dispensar' || caminho === '/api/sino/desfazer') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const lista = caminho === '/api/sino/dispensar' ? lerItensDoSino(dados.itens) : lerChavesDoSino(dados.chaves);
          if (!lista) throw erro(400,'Itens inválidos.');
          try { await (caminho === '/api/sino/dispensar' ? sino.dispensar(eu(),lista) : sino.desfazer(eu(),lista)); } catch { throw erro(503,'O registro do sino não está disponível agora.'); }
          return json(200,{ok:true});
        }
        if (caminho === '/api/push/inscrever') return json(200,await push.inscrever(dono(),dados));
        if (caminho === '/api/push/presenca') { await push.marcarPresenca(dono(),dados.endpoint,agora(),{vendo:typeof dados.vendo === 'string' ? dados.vendo : null,fora:dados.fora === true}); return json(200,{ok:true}); }
        // An agent's "Notify me", from the settings drawer: only the person's own, on all their devices.
        if (caminho === '/api/avisos/me-avisar') {
          const id = dados.agente === undefined || dados.agente === null ? 'revy' : dados.agente;
          if (!idValido(id) || !Object.hasOwn(lerAgentes(raiz), id)) throw erro(404,'Esse agente não existe mais.');
          return json(200,await preferenciasDeAviso.gravar(dono(),id,dados.nivel));
        }
        if (caminho === '/api/conversas/ocultar') return json(200,await conversas.ocultar(dono(),dados.ids));
        // Rename, for any agent's conversation: only the owner. A card conversation keeps the card title (the Board one,
        // the PR's and the notices'): renaming only the conversation would leave two names for the same thing.
        if (caminho === '/api/conversas/renomear') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          if (esteiraLigada() && await rotasEsteira.ehDeCard(dados.id)) throw erro(409,'A conversa de um card leva o título do card.');
          return json(200,await conversas.renomear(dono(),dados.id,dados.titulo));
        }
        if (caminho === '/api/composio/atualizar') {
          if (!pessoasLigado()) return json(200,{contas:await atualizarContas(dados.toolkit)});
          if (!podeComposio()) throw erro(403,'Só o dono.');
          return json(200,{contas:visiveisPara(await atualizarContas(dados.toolkit),eu())});
        }
        if (caminho === '/api/composio/ligar') {
          if (!podeComposio()) throw erro(403,'Só o dono.');
          const { mexidos, erroAoReiniciar } = await ligarComposio({raiz,env:env ?? process.env,url:dados.url,chave:dados.chave,buscar:buscarMcp,regenerar,reiniciar:() => reiniciar(['gateway'],{raiz})});
          return json(200,{ok:true,...(erroAoReiniciar && {aviso:'Ligado, mas o assistente não reiniciou sozinho. Tente de novo em instantes.'}),commit:await gravarNoGit(mexidos)});
        }
        // Developer GitHub by device code (github-login.mjs): only the owner and only without login; the token stays in gh.
        if (caminho === '/api/configuracoes/github/entrar' || caminho === '/api/configuracoes/github/esperar') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          resposta.setHeader('Cache-Control','no-store');
          if (caminho.endsWith('/entrar')) return json(200,await loginGithub.entrar());
          const parar = new AbortController();
          resposta.once('close',() => parar.abort());
          return json(200,await loginGithub.esperar({sinal:parar.signal}));
        }
        // The DeepSeek key (direct or OpenCode Go) through the Settings step. Only the owner; the key does not come back in the response.
        if (caminho === '/api/configuracoes/chave') {
          if (!ehDono()) throw erro(403,'Só o dono.');
          const { mexidos, aviso, erroAoReiniciar } = await ligarChaveDeModelo({raiz,env:env ?? process.env,provedor:dados.provedor,chave:dados.chave,buscar:buscarProvedor,regenerar,reiniciar:() => reiniciar(['gateway'],{raiz})});
          return json(200,{ok:true,...(aviso && {aviso}),...(erroAoReiniciar && {aviso:'Chave ligada, mas o assistente não reiniciou sozinho. Tente de novo em instantes.'}),commit:await gravarNoGit(mexidos)});
        }
        if (['/api/composio/adicionar','/api/composio/renomear','/api/composio/dona'].includes(caminho)) {
          if (!podeComposio()) throw erro(403,'Só o dono.');
          if (caminho === '/api/composio/adicionar') return json(200,await contasComposio.adicionar(dados,eu()));
          if (caminho === '/api/composio/renomear') return json(200,await contasComposio.renomear(dados,eu()));
          return json(200,contasComposio.definirDona(dados,eu()));
        }
        if (caminho === '/api/skills/salvar') { if (sessaoAtual.pessoa && !ehDono()) throw erro(403,'Só o dono.'); return json(200,salvarSkill(raiz,dados)); }
        // Skill default account: only the owner; swaps, adds or removes only the SKILL.md frontmatter line.
        if (caminho === '/api/skills/conta') {
          if (sessaoAtual.pessoa && !ehDono()) throw erro(403,'Só o dono.');
          if (dados.conta !== null && !lerContas(raiz).contas.some(c => c.nome === dados.conta)) throw erro(400,'Conta do Claude desconhecida.');
          const arquivo = caminhoDaSkill(raiz,dados.skill);
          if (!existsSync(arquivo)) throw erro(404,'Skill não encontrada.');
          gravarAtomico(arquivo,trocarContaDaSkill(await readFile(arquivo,'utf8'),dados.conta));
          return json(200,{contaClaude:dados.conta,commit:await gravarNoGit([relative(realpathSync(raiz),arquivo).split(sep).join('/')])});
        }
        // Delete skill or routine: only the owner, through the sheet's confirmation. Writes directly and git follows.
        if (caminho === '/api/skills/remover') { dono(); const r = removerSkill(raiz,dados.skill); if (lerQuemUsa(raiz)[dados.skill]) r.mexidos.push(definirQuemUsa(raiz,dados.skill,null)); return json(200,{...r,commit:await gravarNoGit(r.mexidos)}); }
        // Revoke level 3 script: only the owner. It runs again only with a new approved proposal.
        if (caminho === '/api/skills/revogar-script') {
          const por = sessaoAtual.pessoa ?? dono(), pessoas = lerPessoas(raiz);
          let rel;
          try { rel = revogarScript(raiz,String(dados.skill ?? ''),String(dados.acao ?? ''),{por,ehDono:p => pessoas[p]?.dono === true,agora:agora()}); }
          catch (falha) { throw erro(409, falha.message); }
          return json(200,{scripts:estadoDosScripts(raiz,dados.skill),commit:await gravarNoGit([rel])});
        }
        if (caminho === '/api/rotinas/remover') {
          dono();
          if (typeof dados.id !== 'string' || !lerCrons(raiz).some(c => c.id === dados.id)) throw erro(404,'Rotina não encontrada.');
          removerCron(raiz,dados.id);
          return json(200,{id:dados.id,commit:await gravarNoGit([relativo.crons])});
        }
        // Returns only the text: the person sends to the agent after checking the transcription.
        if (caminho === '/api/agente/audio') { resposta.setHeader('Cache-Control','no-store'); return json(200,{texto:await audio.transcrever({base64:dados.audio,tipo:dados.tipo})}); }
        if (caminho === '/api/arquivos/enviar') { resposta.setHeader('Cache-Control','no-store'); return json(200,salvarAnexo(raiz,dono(),dados)); }
        // Accept or Refuse on the card: only the dashboard owner, and only a request made on their profile.
        if (caminho === '/api/aprovacoes/decidir') {
          // "Always allow": only the owner, only on Accept, and only on the request the server stored as releasable (ops/approval/autonomy.mjs).
          if (dados.sempre === true) {
            if (!ehDono()) throw erro(403,'Só o dono muda o que o agente faz sozinho.');
            if (dados.decisao !== 'aceitar' || (await lerAprovacao(aprovacoes,dados.id))?.sempre !== true) throw erro(400,'Esta ação sempre pede o seu sim.');
          }
          // Merge and test release: only the owner, and it is the engine that decides and carries it out (ops/open-source/requests.mjs).
          const pedidoDoMotor = await lerAprovacao(aprovacoes,dados.id);
          if (isEngineRequest(pedidoDoMotor)) {
            if (!ehDono() || pessoaDaEntrada(pedidoDoMotor.agente) !== dono()) throw erro(403,'Só o dono decide este pedido.');
            const feito = servidor.openSource ? await servidor.openSource.press({id:dados.id,person:dono(),decisao:dados.decisao}) : {erro:'O agente ainda não está no ar. Nada foi feito.'};
            return json(feito.erro ? 409 : 200,{...(feito.erro && {erro:feito.erro}),...(feito.aprovacao && {aprovacao:publica(feito.aprovacao)})});
          }
          const r = await decidir(aprovacoes,{id:dados.id,pessoa:dono(),decisao:dados.decisao,evento:dados.evento},agora());
          if (r.erro) return json(/^Quem aprova/.test(r.erro) ? 403 : 409,{erro:r.erro,...(r.aprovacao && {aprovacao:publica(r.aprovacao)})});
          if (r.aprovacao.estado === 'recusado') sinalizar({pessoa:dono(),tipo:'recusa_sim',conversa:r.aprovacao.sessao ?? null,detalhe:{titulo:r.aprovacao.titulo,onde:r.aprovacao.onde,tool:r.aprovacao.tool}});
          // This time's yes already counts; if the list does not write, the agent just asks again next time.
          let avisoSempre = false;
          if (dados.sempre === true) { try { await liberarSempre({raiz,banco:autonomia,por:eu(),pedido:r.aprovacao,acao:nomeDaAcao(r.aprovacao.tool),frase:fraseDaTool(r.aprovacao.tool)}); } catch (e) { console.error(`Painel: o "Sempre deixar" não foi guardado: ${e?.message ?? e}`); avisoSempre = true; } }
          // A routine's "Want to allow?": Accept adds the tool to its approved list.
          if (r.aprovacao.estado === 'aceito' && r.aprovacao.tipo === 'liberar') { liberarAcao(raiz,r.aprovacao.cron,r.aprovacao.tool); await gravarNoGit([relativo.crons]); }
          // Telegram or WhatsApp request: the agent resumes there. Without waiting, so the click response is not held.
          // A collaborator (approver) or delegated agent (conversation) request: the requester's conversation continues, or they get the refusal notice.
          if ((r.aprovacao.aprovador || r.aprovacao.conversa) && caminhoDaDecisao(r.aprovacao) !== 'claude-code') Promise.resolve().then(() => retomarColaborador(r.aprovacao,dados.decisao)).catch(() => console.error('Painel: a conversa de quem pediu não foi retomada.'));
          const canalDoPedido = r.aprovacao.aprovador ? 'nenhum' : caminhoDaDecisao(r.aprovacao);
          if (['telegram','whatsapp'].includes(canalDoPedido)) Promise.resolve().then(() => retomar(r.aprovacao,dados.decisao)).catch(() => console.error(`Painel: o agente não retomou a conversa do ${canalDoPedido === 'whatsapp' ? 'WhatsApp' : 'Telegram'}.`));
          return json(200,{aprovacao:publica(r.aprovacao),...(avisoSempre && {avisoSempre:true})});
        }
        // "Summarize and continue in a new conversation": the summary comes from the conversation session, on its model.
        if (caminho === '/api/agente/resumir') {
          const desistiu = new AbortController();
          resposta.on('close', () => { if (!resposta.writableEnded) desistiu.abort(); });
          if (typeof dados.conversa === 'string' && !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          const quem = dono(), motor = await motorDaConversa(dados,quem);
          if (motor?.soClaudeCode) throw erro(409,'Este agente não roda nesse modelo. Escolha outro no seletor.');
          const { escolha, aviso } = await escolhaComTeto(escolhaPermitida(dados), quem);
          const r = await noGateway(escolha, () => agente.resumir({conversa:dados.conversa,escolha,sinal:desistiu.signal,pessoa:sessaoAtual.pessoa ?? undefined,...(motor && {entrada:motor.entrada})}));
          try { await gastos.registrar({pessoa:quem,conversa:dados.conversa.toLowerCase(),modelo:r.modelo ?? escolha.modelo,custo:r.custo ?? 0}); } catch { /* without database: the cost stays only in the response */ }
          resposta.setHeader('Cache-Control','no-store');
          return json(200,{...r,escolha,...(aviso && {aviso})});
        }
        // Stop button: the only way to cut a turn. Closing the tab or going to another screen does not stop the agent.
        if (caminho === '/api/agente/cancelar') {
          if (typeof dados.conversa === 'string' && !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          // A turn this start is still resuming (waiting for the gateway or the resend): Stop applies to it too.
          return json(200,{cancelado:agente.cancelar({conversa:dados.conversa,pessoa:sessaoAtual.pessoa ?? undefined}) || (typeof dados.conversa === 'string' && retomada.cancelar(dono(),dados.conversa))});
        }
        if (caminho === '/api/claude-code/cancelar') {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          if (typeof dados.conversa !== 'string' || !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          const c = claudeCode.cancelar({conversa:dados.conversa,pessoa:dono()});
          return json(200,c?.fechando ? {cancelado:false,fechando:true} : {cancelado:c || retomada.cancelar(dono(),dados.conversa)});
        }
        // A message with the Claude Code turn in progress: goes in at the next pause between steps (`agora`: cuts the step). Without a turn that
        // listens, `entregue: false` and the screen sends it as the next turn. Na-frente: cuts the step so it reads the waiting ones.
        if (caminho === '/api/claude-code/no-meio' || caminho === '/api/claude-code/na-frente') {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          if (typeof dados.conversa !== 'string' || !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          if (esteiraLigada() && await rotasEsteira.ehDeCard(dados.conversa)) throw erro(409,DO_CARD);
          resposta.setHeader('Cache-Control','no-store');
          if (caminho === '/api/claude-code/na-frente') return json(200,claudeCode.naFrente({conversa:dados.conversa,pessoa:dono()}));
          const anexos = Array.isArray(dados.anexos) && dados.anexos.length ? dados.anexos : undefined;
          return json(200,claudeCode.mensagemNoMeio({conversa:dados.conversa,pessoa:dono(),texto:dados.texto,anexos,agora:dados.agora === true}));
        }
        if (caminho === '/api/claude-code/navegador') {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          if (typeof dados.conversa !== 'string' || !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          resposta.setHeader('Cache-Control','no-store');
          return json(200,await claudeCode.escolherNavegador({conversa:dados.conversa,id:dados.navegador}));
        }
        // Use of an account's 5-hour and 7-day windows: only the owner and only with the accounts module on.
        // Limit card: really rereads an account's use of Claude (the same read as Settings, a minimal prompt
        // on haiku, one per account at a time) and returns the limits already with it. The browser asks account by account.
        // Which Claude account the trail item shows (applies on every device); the choice stays outside git.
        if (caminho === '/api/limites/menu') {
          if (!ehDono()) throw erro(403,'Só o dono vê os limites.');
          if (typeof dados.conta !== 'string' || !lerContas(raiz).contas.some(c => c.nome === dados.conta)) throw erro(400,'Conta do Claude desconhecida.');
          resposta.setHeader('Cache-Control','no-store');
          gravarContaDoMenu(raiz,dados.conta);
          return json(200,await limitesProvedores.ler({claudeLigado:true}));
        }
        if (caminho === '/api/limites/atualizar') {
          if (!ehDono()) throw erro(403,'Só o dono vê os limites.');
          if (typeof dados.conta !== 'string' || !lerContas(raiz).contas.some(c => c.nome === dados.conta)) throw erro(400,'Conta do Claude desconhecida.');
          resposta.setHeader('Cache-Control','no-store');
          await claudeCode.atualizarLimites(dados.conta);
          return json(200,await limitesProvedores.ler({claudeLigado:true}));
        }
        if (caminho === '/api/claude-contas/limites') {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          if (typeof dados.conta !== 'string' || !lerContas(raiz).contas.some(c => c.nome === dados.conta)) throw erro(400,'Conta do Claude desconhecida.');
          resposta.setHeader('Cache-Control','no-store');
          return json(200,{janelas:await claudeCode.atualizarLimites(dados.conta)});
        }
        // Settings accounts, Models. Add also serves "Sign in again": registers if new and opens the login, which
        // returns the link; the pasted code goes to the same process. Add, rename and remove become owner commits.
        // Wait: on the person's PC the login finishes alone, without code; the screen asks again while { fim: false } comes.
        if (/^\/api\/claude-contas\/(adicionar|codigo|esperar|renomear|remover)$/.test(caminho)) {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          resposta.setHeader('Cache-Control','no-store');
          const acao = caminho.slice(19), texto = v => (typeof v === 'string' ? v.trim() : '');
          const existe = nome => lerContas(raiz).contas.some(c => c.nome === nome);
          if (acao === 'adicionar') {
            const nome = texto(dados.nome);
            const commit = existe(nome) ? null : await gravarNoGit(adicionarConta(raiz, nome, { home: casaClaude }).mexidos);
            // The history folder and link also for an account already in the registry (new VPS, backup, SSH login).
            prepararPasta(nome, casaClaude);
            return json(200,{...(await loginClaude.comecar(nome)),commit});
          }
          if (acao === 'codigo') {
            const nome = texto(dados.nome);
            if (!existe(nome)) throw erro(400,'Conta do Claude desconhecida.');
            const r = await loginClaude.codigo(nome, dados.codigo);
            const estado = await claudeCode.estado({ forcar: true, conta: nome });
            if (!r.ok && estado?.estado !== 'logado') throw erro(400,'O Claude recusou o código. Clique em Entrar de novo e use o código novo.');
            return json(200,{estado});
          }
          if (acao === 'esperar') {
            const nome = texto(dados.nome);
            if (!existe(nome)) throw erro(400,'Conta do Claude desconhecida.');
            const r = await loginClaude.esperarFim(nome, ESPERA_DO_LOGIN_MS);
            if (!r) return json(200,{fim:false});
            return json(200,{fim:true,estado:await claudeCode.estado({ forcar: true, conta: nome })});
          }
          const de = acao === 'renomear' ? texto(dados.de) : texto(dados.nome), para = acao === 'renomear' ? texto(dados.para) : null;
          // With a turn or use read running on the account, touching its folder would leave claude writing to the old place.
          // An open forgotten login does not hold: it is closed first.
          if (claudeCode.emUso?.(de)) throw erro(409,`A conta ${de} está em uso agora. Espere terminar e tente de novo.`);
          const r = acao === 'renomear' ? renomearConta(raiz, de, para, { home: casaClaude }) : removerConta(raiz, de, { home: casaClaude });
          loginClaude.encerrar(de);
          // Skills and projects pointing to it follow the new name (or stay without account), in the same commit; the use and
          // conversations too. A conversation the database could not switch falls to the default with a notice, at run time.
          // The registry already changed: if the swap bursts midway, what was written goes to commit anyway and the error says what is missing.
          const mexidos = [...r.mexidos];
          let falhou = null;
          try { trocarReferencias(raiz, de, para, mexidos); moverLimites(raiz, de, para); } catch (e) { falhou = e; }
          try { await conversas.trocarContaClaude?.(de, para); } catch (e) { console.error(`Painel: as conversas da conta ${de} não foram trocadas: ${e?.message ?? e}`); }
          const commit = await gravarNoGit(mexidos);
          if (falhou) {
            console.error(`Painel: a troca das referências da conta ${de} parou no meio: ${falhou?.message ?? falhou}`);
            throw erro(500,`A conta ${de} foi ${acao === 'renomear' ? `renomeada para ${para}` : 'removida'}, mas a troca nas skills e projetos parou no meio (${falhou?.message ?? falhou}). Confira os que ainda citam ${de}.`);
          }
          return json(200,{contas:await claudeCode.contas(),commit});
        }
        if (caminho === '/api/claude-code/mensagem' || caminho === '/api/claude-code/resumir') {
          if (!ehDono()) throw erro(403,'Só o dono usa o Claude.');
          if (typeof dados.conversa === 'string' && !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          // Card conversation: only the pipeline speaks in it (claude-code.mjs also refuses by the cycle mark).
          if (esteiraLigada() && await rotasEsteira.ehDeCard(dados.conversa)) throw erro(409,DO_CARD);
          const quem = dono(), pedidoEm = agora(), conversaDoTurno = typeof dados.conversa === 'string' ? dados.conversa.toLowerCase() : null;
          // With `agente`: the entry comes from the registry; model and effort are the conversation's, as on Revy.
          const motor = await motorDaConversa(dados,quem);
          // The open source agent runs with the model, the effort and the account of its card, whatever the page sent.
          if (motor?.conta) Object.assign(dados,{modelo:motor.modelo,esforco:motor.esforco});
          // Claude Code with DeepSeek (OpenCode Go): only with the key in the environment; uses no account, so it neither writes nor returns one.
          const modeloCC = dados.modelo === undefined || dados.modelo === null ? CLAUDE_CODE.ref : dados.modelo;
          if (!ehClaudeCode(modeloCC) || (ehClaudeCodeOpencode(modeloCC) && !temClaudeCodeDeepseek(env ?? process.env))) throw erro(400,'Modelo indisponível para o Claude.');
          const comConta = contasClaudeLigado() && versaoDoClaude(modeloCC) !== null;
          // Off, the account is always the personal one (today's ~/.claude), whatever comes from the browser. On, the same browser
          // rule: the chosen one and, without it (tab opened before connecting), the registry default; a vanished account falls with a notice.
          const { conta, aviso: avisoConta } = motor?.conta ? { conta: motor.conta, aviso: null } : contasClaudeLigado()
            ? contaEfetiva({ registro: lerContas(raiz), escolhida: typeof dados.conta === 'string' ? dados.conta : null })
            : { conta: 'pessoal', aviso: null };
          // "Summarize and continue": the summary comes from the Claude Code conversation session (claude-code.mjs resumir), on its model and account.
          if (caminho === '/api/claude-code/resumir') {
            const desistiu = new AbortController();
            resposta.on('close', () => { if (!resposta.writableEnded) desistiu.abort(); });
            const r = await claudeCode.resumir({conversa:dados.conversa,pessoa:quem,agente:motor?.agente,conta,modelo:modeloCC,sinal:desistiu.signal});
            resposta.setHeader('Cache-Control','no-store');
            return json(200,{...r,escolha:{modelo:modeloCC,esforco:dados.esforco ?? null,...(comConta && {conta,...(avisoConta && {avisoConta})})}});
          }
          if (typeof dados.conversa === 'string' && retomada.ocupada(quem,dados.conversa)) throw busyChat(RETOMANDO);
          // Continue of the interrupted notice: the midway ones the agent did not read go in a note before the request; the bubble keeps only the request.
          const notaContinuar = dados.continuar === true && typeof dados.conversa === 'string' ? notaDoContinuar(turnosDoChat.lerContinuar(quem,dados.conversa.toLowerCase())) : null;
          // The task the owner tied the message to on screen (Developer chat): goes in a dashboard note, and the text stays as they wrote it.
          const sobre = (await tarefasDoChat?.ligada({pessoa:quem,agente:motor?.agente,numero:dados.tarefa})) ?? null;
          // The busy marker covers the whole route (send, write and push): the deploy does not restart the dashboard midway.
          const soltarConversa = ocuparConversa(quem,dados.conversa,motor?.agente);
          const desfazerApresentacao = await comecarApresentacao(dados,motor,quem).catch(e => { soltarConversa(); throw e; });
          // The running turn stays on disk until the exchange goes to the database, with the midway messages (resume-chat.mjs).
          const turno = desfazerApresentacao || typeof dados.conversa !== 'string' ? null : turnosDoChat.abrir({ motor:'claude-code', dono:quem, conversa:dados.conversa.toLowerCase(), agente:motor?.agente ?? null, ...(sobre && {sobre}), texto:typeof dados.texto === 'string' ? dados.texto : '', ...(typeof dados.skill === 'string' && {skill:dados.skill,chamada:dados.chamada === true}), ...(Array.isArray(dados.anexos) && dados.anexos.length && {anexos:dados.anexos.filter(a => typeof a === 'string')}), ...(typeof dados.projeto === 'string' && {projeto:dados.projeto}), ...(typeof dados.resumo === 'string' && {resumo:dados.resumo}), modelo:modeloCC, esforco:typeof dados.esforco === 'string' ? dados.esforco : null, ...(conta && {conta}), ...(notaContinuar && {nota:notaContinuar}), podePropor:true, desde:agora(), comecou:agora() });
          const r = await durante(async () => {
            const anexos = Array.isArray(dados.anexos) && dados.anexos.length ? dados.anexos : undefined;
            // Skill, project and summary: the same notes as the gateway chat (conversation-context.mjs).
            const contexto = {...(dados.skill !== undefined && dados.skill !== null && {skill:dados.skill,chamada:dados.chamada === true}),...(dados.projeto !== undefined && dados.projeto !== null && {projeto:dados.projeto}),...(dados.resumo !== undefined && dados.resumo !== null && {resumo:dados.resumo})};
            const r = await claudeCode.enviar({texto:paraOAgente(dados.texto),conversa:dados.conversa,esforco:dados.esforco,pessoa:quem,conta,anexos,modelo:modeloCC,...contexto,...(motor && {agente:motor.agente}),ouvirNoMeio:!desfazerApresentacao,...(desfazerApresentacao && {canal:'sistema'}),...(notaContinuar && {nota:notaContinuar}),...(turno && {aoMeio:(meio) => turno.atualizar({meio}),aoProcesso:(processo) => turno.atualizar({processo})}),
              // The introduction is not an owner speech: without the task tools.
              ...(!desfazerApresentacao && comTarefas({pessoa:quem,agente:motor?.agente,conversa:dados.conversa,escolha:{modelo:modeloCC,conta:comConta ? conta : null,esforco:dados.esforco ?? null},desde:pedidoEm,sobre}))});
            // A finished turn (answered or stopped): the old Continue store leaves, used or not (its notice is no longer the last speech).
            if (typeof dados.conversa === 'string') turnosDoChat.apagarContinuar(dados.conversa.toLowerCase());
            const pergunta = {role:'user',texto:dados.texto,...(typeof dados.skill === 'string' && {skill:dados.skill}),...(anexos && {anexos:anexos.map(nome => ({nome}))}),...(sobre && {tarefa:sobre.numero})};
            // The messages Claude read in the middle of the turn stay where it read them, between the reply blocks (turn-switch.mjs).
            const fala = {role:'assistant',texto:r.mensagem,modelo:r.modelo,...(r.uso && {uso:r.uso})};
            // The introduction does not write the question: the hidden request is never an owner message.
            try { await conversas.registrar(quem,{id:dados.conversa,projeto:typeof dados.projeto === 'string' ? dados.projeto : null,modelo:modeloCC,esforco:dados.esforco ?? null,...(motor && {agente:motor.agente}),...(comConta && {contaClaude:conta}),mensagens:desfazerApresentacao ? horaDaTroca(motor?.agente,[fala]) : [...horaDaTroca(motor?.agente,trocaDoTurno(pergunta,r,fala),pedidoEm),...pendentesDoMeio(r)]}); } catch (e) { if (!e?.status) console.error(`Painel: a conversa não foi gravada pelo servidor: ${e?.message ?? e}`); }
            desfazerApresentacao?.concluir();
            await proporDaFala(quem,motor,r.mensagem);
            avisoDeAgente.avisar({pessoa:quem,agente:motor?.agente ?? null,evento:'resposta',titulo:RESPONDEU,conversa:dados.conversa}).catch(() => {});
            return r;
          }).catch(e => { desfazerApresentacao?.(); throw e; }).finally(() => { if (motor && conversaDoTurno) turnoTerminou(raiz,motor.agente,conversaDoTurno,pedidoEm,agora()); turno?.fechar(); soltarConversa(); });
          resposta.setHeader('Cache-Control','no-store');
          return json(200,{...r,escolha:{modelo:modeloCC,esforco:dados.esforco ?? null,...(comConta && {conta,...(avisoConta && {avisoConta})})}});
        }
        // A message with the gateway turn in progress (any OpenClaw agent and model): goes to the turn, which reads it at the next
        // boundary between tools (agent.mjs, mensagemNoMeio). Without a turn that listens, `entregue: false` and the screen queues it.
        if (caminho === '/api/agente/no-meio') {
          if (typeof dados.conversa !== 'string' || !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          if (esteiraLigada() && await rotasEsteira.ehDeCard(dados.conversa)) throw erro(409,DO_CARD);
          resposta.setHeader('Cache-Control','no-store');
          const anexos = Array.isArray(dados.anexos) && dados.anexos.length ? dados.anexos : undefined;
          return json(200,await agente.mensagemNoMeio({conversa:dados.conversa,pessoa:sessaoAtual.pessoa ?? undefined,texto:dados.texto,anexos}));
        }
        if (caminho === '/api/agente/mensagem') {
          // The agent goes on even with the tab closed: the exchange goes to the database and push notifies. What stops it is /api/agente/cancelar.
          if (typeof dados.conversa === 'string' && !(await daPessoa(dados.conversa.toLowerCase(), dono()))) return json(404,{erro:'Conversa não encontrada.'});
          // "My browser" only counts for whoever is on the gateway machine; through the tunnel it becomes the office PC.
          // Card conversation: only the pipeline speaks in it, and it runs on Claude Code (the gateway is not the card's engine).
          if (esteiraLigada() && await rotasEsteira.ehDeCard(dados.conversa)) throw erro(409,DO_CARD);
          const naMaquina = !doTunel(pedido) && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(pedido.socket.remoteAddress);
          const navegador = dados.navegador === 'meu' && !naMaquina ? 'escritorio' : dados.navegador;
          const quem = dono();
          // With `agente`: the entry comes from the agent registry; model and effort are the conversation's, as on Revy.
          const motor = await motorDaConversa(dados,quem);
          if (motor?.soClaudeCode) throw erro(409,'Esse modelo não roda neste agente. Escolha outro no seletor.');
          const { escolha, aviso } = await escolhaComTeto(escolhaPermitida(dados), quem);
          const conversaDoSinal = typeof dados.conversa === 'string' ? dados.conversa.toLowerCase() : null, conversaDoTurno = conversaDoSinal, pedidoEm = agora();
          const refeita = typeof dados.texto === 'string' && dados.apresentacao !== true ? reformulou(quem, dados.texto, agora()) : null;
          if (refeita) sinalizar({pessoa:quem,tipo:'reformulada',conversa:conversaDoSinal,detalhe:refeita});
          if (typeof dados.conversa === 'string' && retomada.ocupada(quem,dados.conversa)) throw busyChat(RETOMANDO);
          // Continue of the interrupted notice: the midway ones the agent did not read go in a note before the request; the bubble keeps only the request.
          const notaContinuar = dados.continuar === true && typeof dados.conversa === 'string' ? notaDoContinuar(turnosDoChat.lerContinuar(quem,dados.conversa.toLowerCase())) : null;
          // The busy marker covers the whole route (send, spends, write and push): the deploy does not restart the dashboard midway.
          const soltarConversa = ocuparConversa(quem,dados.conversa,motor?.agente);
          const desfazerApresentacao = await comecarApresentacao(dados,motor,quem).catch(e => { soltarConversa(); throw e; });
          // The running turn stays on disk until the exchange goes to the database: a dashboard restarting midway resumes it (resume-chat.mjs).
          // The introduction does not: its mark returns alone in 10 min. `unidade`: the CLI scope, which stays alive without the dashboard.
          const unidade = `brain-chat-${randomUUID()}`;
          const turno = desfazerApresentacao || typeof dados.conversa !== 'string' ? null : turnosDoChat.abrir({ motor:'openclaw', dono:quem, sessao:sessaoAtual.pessoa ?? null, conversa:dados.conversa.toLowerCase(), agente:motor?.agente ?? null, entrada:motor?.entrada ?? null, texto:typeof dados.texto === 'string' ? dados.texto : '', ...(typeof dados.skill === 'string' && {skill:dados.skill,chamada:dados.chamada === true}), ...(Array.isArray(dados.anexos) && dados.anexos.length && {anexos:dados.anexos.filter(a => typeof a === 'string')}), ...(typeof dados.projeto === 'string' && {projeto:dados.projeto}), ...(navegador && {navegador}), ...(dados.tela && typeof dados.tela === 'object' && {tela:dados.tela}), ...(dados.criar && typeof dados.criar === 'object' && {criar:dados.criar}), ...(typeof dados.resumo === 'string' && {resumo:dados.resumo}), escolha, unidade, ...(notaContinuar && {nota:notaContinuar}), podePropor:Boolean(motor || ehDono()), desde:agora(), comecou:agora() });
          const r = await durante(async () => {
          let r;
          try { r = await noGateway(escolha, () => agente.enviar({...dados,texto:paraOAgente(dados.texto),navegador,escolha,pessoa:sessaoAtual.pessoa ?? undefined,entrada:motor?.entrada,agente:motor?.agente,unidade,nota:notaContinuar,ouvirNoMeio:!desfazerApresentacao,...(turno && {aoMeio:(meio) => turno.atualizar({meio})})})); }
          catch (e) {
            if (e.status === 499) sinalizar({pessoa:quem,tipo:'cortado',conversa:conversaDoSinal});
            if (e.custo > 0) { try { await gastos.registrar({pessoa:quem,conversa:conversaDoSinal,modelo:escolha.modelo,custo:e.custo}); } catch { /* without database */ } }
            throw e;
          }
          // A finished turn (answered or stopped): the old Continue store leaves, used or not.
          if (typeof dados.conversa === 'string') turnosDoChat.apagarContinuar(dados.conversa.toLowerCase());
          if (r.parado) sinalizar({pessoa:quem,tipo:'cortado',conversa:conversaDoSinal});
          try { await gastos.registrar({pessoa:quem,conversa:dados.conversa?.toLowerCase() ?? null,modelo:r.modelo ?? escolha.modelo,custo:r.custo ?? 0}); } catch { /* without database: the cost stays only in the response */ }
          // The exchange goes to history already here: a phone with the screen off never gets to save. The browser save, if it comes, rewrites with steps and screenshots.
          const pergunta = {role:'user',texto:dados.texto,...(typeof dados.skill === 'string' && {skill:dados.skill}),...(Array.isArray(dados.anexos) && dados.anexos.length && {anexos:dados.anexos.map(nome => ({nome}))})};
          const fala = {role:'assistant',texto:r.mensagem,...(Number.isFinite(r.custo) && {custo:r.custo}),...(r.modelo && {modelo:r.modelo}),...(r.uso && {uso:r.uso})};
          // The messages it read in the middle of the turn stay where it read them, between the reply blocks (turn-switch.mjs).
          try { await conversas.registrar(quem,{id:dados.conversa,projeto:dados.projeto ?? null,modelo:escolha.modelo ?? null,esforco:escolha.esforco ?? null,...(motor && {agente:motor.agente}),mensagens:desfazerApresentacao ? [fala] : [...trocaDoTurno(pergunta,r,fala),...pendentesDoMeio(r)]}); } catch (e) { if (!e?.status) console.error(`Painel: a conversa não foi gravada pelo servidor: ${e?.message ?? e}`); }
          desfazerApresentacao?.concluir();
          await proporDaFala(quem,motor,r.mensagem);
          // Reply ready with the tab closed or phone locked: push. The text does not go in the notification (locked screen).
          if (typeof dados.conversa === 'string') avisoDeAgente.avisar({pessoa:quem,agente:motor?.agente ?? null,evento:'resposta',titulo:RESPONDEU,conversa:dados.conversa}).catch(() => {});
          return r;
          }).catch(e => { desfazerApresentacao?.(); throw e; }).finally(() => { if (motor && conversaDoTurno) turnoTerminou(raiz,motor.agente,conversaDoTurno,pedidoEm,agora()); turno?.fechar(); soltarConversa(); });
          return json(200,{...r,escolha,...(aviso && {aviso})});
        }
        // Personal WhatsApp: only the owner, always that of their own session (personal-whatsapp.mjs).
        if (caminho.startsWith('/api/whatsapp-pessoal/')) {
          if (!ehDono()) throw erro(403,'Só o dono.');
          resposta.setHeader('Cache-Control','no-store');
          const quem = eu(), acao = caminho.slice(22);
          const { mexidos = [], ...r } = acao === 'conectar' ? await whatsappPessoal.conectar(quem) : acao === 'agentes' ? await whatsappPessoal.escolherAgentes(quem,dados.agentes,regenerar)
            : acao === 'desconectar' ? await whatsappPessoal.desconectar(quem,regenerar) : await whatsappPessoal.apagarMensagens(quem);
          return json(200,mexidos.length ? {...r,commit:await gravarNoGit(mexidos)} : r);
        }
        if (caminho.startsWith('/api/canal-whatsapp/')) {
          if (!ehDono()) throw erro(403,'Só o dono conecta o canal WhatsApp.');
          resposta.setHeader('Cache-Control','no-store');
          const pessoa = sessaoAtual.pessoa ?? estadoDoAgente().dono;
          // The agent comes in the body (`agente`); without it, Revy.
          const pedido = typeof dados.agente === 'string' ? dados.agente : undefined;
          // Connect the channel (and change the number): starts in the background; the progress comes from GET /andamento.
          if (caminho === '/api/canal-whatsapp/ligar') return json(200,ligacaoWhatsapp.ligar({numero:dados.numero,gravar:gravarNoGit,agente:pedido}));
          if (caminho === '/api/canal-whatsapp/desconectar') return json(200,await ligacaoWhatsapp.desligar({pessoa,gravar:gravarNoGit,agente:pedido}));
          const { agente, conta } = agenteDoZap(raiz, pedido);
          if (!whatsappDoAgente(raiz, agente)) return json(404,{erro:'Página não encontrada.'});
          if (caminho === '/api/canal-whatsapp/conectar') return json(200,await canalWhatsapp.iniciar({sessao:token,pessoa,conta}));
          // A browser that gives up waiting aborts the request; the flow keeps counting for the next call.
          const parar = new AbortController();
          resposta.once('close',() => parar.abort());
          return json(200,await canalWhatsapp.esperar({sessao:token,pessoa,sinal:parar.signal,conta}));
        }
        const por = dono();
        try {
          if (caminho === '/api/fila/recusar') return json(200,await recusar(raiz,dados.id,{por,motivo:typeof dados.motivo === 'string' ? dados.motivo : ''}));
          const p = await aprovar(raiz,dados.id,{por,peloPainel:true});
          let commit;
          try {
            // The timer may hold the git-sync lock: tries again, without stopping the dashboard while waiting.
            let r;
            for (let i = 0; i < 5; i++) {
              if (i) await new Promise(ok => setTimeout(ok,pausaSync));
              r = await sincronizar({raiz,mensagem:mensagemDaProposta(p),apenas:p.mexidos});
              if (r.status !== 'ocupado') break;
            }
            commit = r.status;
          } catch { commit = 'falhou'; }
          return json(200,{proposta:p,commit});
        } catch (falha) { throw erroDaFila(falha); }
      }
      if (!['GET','HEAD'].includes(pedido.method)) { resposta.setHeader('Allow','GET, HEAD'); return terminar(405,'Painel somente leitura.'); }
      if (caminho === '/api/estado') {
        // Everyone's consumption, connections and routines: only the owner (the old login falls to the agent owner).
        if (sessaoAtual.pessoa && lerPessoas(raiz)[sessaoAtual.pessoa]?.dono !== true) return json(403,{erro:'Só o dono.'});
        resposta.setHeader('Content-Type', 'application/json; charset=utf-8');
        renovarCanal(); renovarZap();
        const estado = await snapshot({ raiz, agora: agora(), buscar, ambiente: env ?? process.env, telegram: canal.estado, canalWhatsapp: zap.estado, estadoOpenClaw, contasComposio: contasComposio.vistas(sessaoAtual.pessoa ?? agente.estado(undefined).dono), pessoa: sessaoAtual.pessoa ?? agente.estado(undefined).dono, claudeLogado: await claudeLogado() });
        if (typeof estado.saude?.resumo === 'string') estado.saude = { ...estado.saude, resumo: traduzirFrase(idioma(), estado.saude.resumo), itens: (estado.saude.itens ?? []).map((i) => ({ ...i, nome: traduzirFrase(idioma(), i.nome), texto: traduzirFrase(idioma(), i.texto) })) };
        if (estado.consumo?.provedores) estado.consumo = { ...estado.consumo, provedores: estado.consumo.provedores.map((p) => ({ ...p, ...(p.motivo && { motivo: traduzirFrase(idioma(), p.motivo) }), ...(p.falha && { falha: traduzirFrase(idioma(), p.falha) }) })) };
        // Name only of our sources: the others' is what the person connected.
        const daCasa = new Set(['brain', 'modelo', 'navegador']);
        if (Array.isArray(estado.conexoes)) estado.conexoes = estado.conexoes.map((c) => ({ ...c, ...(daCasa.has(c.id) && { nome: traduzirFrase(idioma(), c.nome) }), ...(c.nota && { nota: traduzirFrase(idioma(), c.nota) }) }));
        return json(200, estado);
      }
      const marca = /^\/marcas\/composio\/([a-z0-9_]+)\.svg$/.exec(caminho);
      if (marca) {
        let svg = await readFile(resolve(pastaMarcas(raiz), marca[1] + '.svg')).catch(() => null);
        // Catalog app logo: downloaded the first time the screen asks (the CSP does not let the page fetch outside).
        // Only apps on the list and one attempt per hour, so the route does not become a downloader of anything.
        if (!svg && appDoCatalogo(raiz, marca[1]) && !(agora() - (logosFalhas.get(marca[1]) ?? -Infinity) < 3_600_000)) {
          await baixarMarcas({ raiz, slugs: [marca[1]], buscar: buscarMarcas }).catch(() => {});
          svg = await readFile(resolve(pastaMarcas(raiz), marca[1] + '.svg')).catch(() => null);
          if (!svg) logosFalhas.set(marca[1], agora());
        }
        if (!svg) return terminar(404, 'Página não encontrada.');
        resposta.setHeader('Content-Type', 'image/svg+xml');
        resposta.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
        // Account logo: rarely changes, so it stays kept like the other dashboard images.
        resposta.setHeader('Cache-Control', IMAGEM_GUARDADA);
        return terminar(200, svg);
      }
      const fonte = /^\/marcas\/fontes\/([a-z][a-z0-9_]{0,40})\.(svg|png|ico)$/.exec(caminho);
      if (fonte) {
        const img = await readFile(resolve(pastaFontes(raiz), `${fonte[1]}.${fonte[2]}`)).catch(() => null);
        if (!img) return terminar(404, 'Página não encontrada.');
        resposta.setHeader('Content-Type', { svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon' }[fonte[2]]);
        resposta.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
        resposta.setHeader('Cache-Control', IMAGEM_GUARDADA);
        return terminar(200, img);
      }
      // The old channel page became Revy's block in Settings: whoever had the address kept falls there.
      if (caminho === '/canal-whatsapp') {
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê o canal WhatsApp.');
        return ir(302, '/agente?id=revy#whatsapp');
      }
      if (caminho === '/memoria' && !donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê o que guardo sobre ele.');
      if (caminho === '/configuracoes' && !donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê a Configuração.');
      if (caminho === '/monitor' && !donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê o Monitor.');
      if (caminho === '/rotinas') {
        if (!rotinasLigado(raiz)) return terminar(404, 'Página não encontrada.');
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê as rotinas.');
      }
      // All the QA screenshots of a card on one page (no JavaScript, own CSP). Only the owner, module on.
      const dePrints = /^\/card\/([1-9]\d{0,8})\/prints$/.exec(caminho);
      if (dePrints) {
        if (!esteiraLigada()) return terminar(404, 'Página não encontrada.');
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê os prints.');
        let dados;
        try { dados = await rotasEsteira.prints(Number(dePrints[1])); } catch (e) { if (e?.status === 404) return terminar(404, 'Card não encontrado.'); throw e; }
        resposta.setHeader('Content-Type', 'text/html; charset=utf-8');
        resposta.setHeader('Content-Security-Policy', CSP_DOS_PRINTS);
        resposta.setHeader('Cache-Control', 'no-store');
        return terminar(200, paginaDePrints(dados));
      }
      if (caminho === '/quadro') {
        if (!esteiraLigada()) return terminar(404, 'Página não encontrada.');
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê o quadro.');
      }
      if (caminho === '/prospeccao') {
        if (!prospeccaoLigada()) return terminar(404, 'Página não encontrada.');
        if (!donoDaSessao(sessaoAtual)) return terminar(403, 'Só o dono vê o quadro.');
      }
      const ocultar = lerCliente(raiz).ocultar;
      if (ocultar.includes(TRILHO_ATIVO[caminho])) return terminar(404, 'Página não encontrada.');
      if (PAGINAS[caminho]) {
        resposta.setHeader('Content-Type', 'text/html; charset=utf-8');
        resposta.setHeader('Speculation-Rules', '"/especulacao.json"');
        // A session opened before this mark existed (or with the mark erased): the page gets it here.
        if (cookieSessao(pedido.headers.cookie, COOKIE_VISTA) !== vistaDe(token)) {
          resposta.setHeader('Set-Cookie', `${COOKIE_VISTA}=${vistaDe(token)}; SameSite=Lax; Path=/; Max-Age=${Math.max(0, Math.floor((sessaoAtual.validade - agora()) / 1000))}${publico() ? '; Secure' : ''}`);
        }
        if (caminho === '/vps') resposta.setHeader('Content-Security-Policy', CSP_VPS);
        // Voice on and owner: the conversation may open Google's WebSocket. Off, the CSP is the usual one.
        if (caminho === '/conversa' && vozLigada() && donoDaSessao(sessaoAtual)) resposta.setHeader('Content-Security-Policy', CSP_VOZ);
        const arquivo = caminho === '/quadro' && chatLigado(raiz, new URLSearchParams(consulta).get('agente') ?? '') ? QUADRO_POR_AGENTE : PAGINAS[caminho];
        return terminar(200, VERSAO.marcar(await pagina(arquivo, caminho, donoDaSessao(sessaoAtual), donoDaSessao(sessaoAtual) && filaMultipessoa(raiz), donoDaSessao(sessaoAtual) && rotinasLigado(raiz), ocultar, idioma(), raiz, { consulta, navegador: pedido.headers['user-agent'] }), caminho));
      }
      // voice* files: with the module off they are the same 404 as a nonexistent file.
      if (/^\/voice[-.]/.test(caminhoDecodificado(caminho)) && !vozLigada()) return terminar(404, 'Página não encontrada.');
      const estatico = COMUNS[caminho] ? { arquivo: resolve(COMUM, COMUNS[caminho]), tipo: TIPOS['.mjs'] } : arquivoPublico(caminho);
      if (!estatico) return terminar(404, 'Página não encontrada.');
      let conteudo;
      try { conteudo = await readFile(estatico.arquivo); } catch (falha) { if (falha.code === 'ENOENT' || falha.code === 'EISDIR') return terminar(404, 'Página não encontrada.'); throw falha; }
      resposta.setHeader('Content-Type', estatico.tipo);
      if (estatico.tipo.startsWith('image/') && !VERSAO.daVersaoAtual(caminho, consulta)) {
        const etiqueta = `"${sha(conteudo).slice(0, 32)}"`;
        resposta.setHeader('Cache-Control', IMAGEM_GUARDADA);
        resposta.setHeader('ETag', etiqueta);
        if ((pedido.headers['if-none-match'] ?? '').split(',').some((e) => e.trim().replace(/^W\//, '') === etiqueta)) { resposta.removeHeader('Content-Type'); return terminar(304); }
      }
      await terminarArquivo(/^text\/(javascript|css)/.test(estatico.tipo) ? VERSAO.marcar(conteudo.toString('utf8'), caminho) : conteudo, estatico.tipo);
    } catch (falha) {
      // A response already started does not change status: closes. And a failed command's `status` is an exit code (1, 128), not HTTP:
      // Node refuses or leaves the request hanging, and its message is not for the screen.
      if (resposta.headersSent) return resposta.destroy();
      const status = Number.isInteger(falha?.status) && falha.status >= 400 && falha.status <= 599 ? falha.status : null;
      if (caminho.startsWith('/api/')) return json(status ?? (falha?.code === 'ENOENT' ? 404 : 500),{erro:status ? falha.message : caminho.startsWith('/api/skills') ? 'Não foi possível abrir a skill.' : 'Não foi possível concluir. Tente atualizar.',...(falha?.codigo && {codigo:falha.codigo})});
      terminar(status ?? 500, status ? falha.message : 'Não foi possível ler o estado local. Tente atualizar.');
    }
  });

  servidor.on('upgrade', (pedido, socket, cabeca) => {
    const recusar = linha => { socket.on('error', () => {}); /* a client that does not read does not hold the socket open */ socket.setTimeout(2000, () => socket.destroy()); socket.end(`HTTP/1.1 ${linha}\r\nConnection: close\r\n\r\n`, () => socket.destroy()); };
    const token = tokenDaSessao(pedido.headers.cookie, porHttps(pedido));
    const sessao = sessoes.get(token);
    if (!(sessao?.validade > agora()) || trancado(pedido)) return recusar('401 Unauthorized');
    if (!permitida(pedido) || !donoDaSessao(sessao)) return recusar('403 Forbidden');
    telaVps.upgrade(pedido, socket, cabeca);
    if (socket.destroyed) return;
    if (!telasAbertas.has(token)) telasAbertas.set(token, new Set());
    telasAbertas.get(token).add(socket);
    socket.once('close', () => { const set = telasAbertas.get(token); set?.delete(socket); if (set?.size === 0) telasAbertas.delete(token); });
  });
  servidor.on('close', () => clearInterval(varrerTelas));
  servidor.apps = appsDoPainel;
  servidor.on('close', () => appsDoPainel?.encerrar());
  servidor.esteira = esteira;
  servidor.telegramNoPainel = telegramNoPainel;
  // The tasks chat routine queries and creates; the rest waits for the owner in the conversation. Only the owner's, like the chat.
  servidor.tarefasDaRotina = ({ pedido, rotina, nomeDaRotina, ...t }) => (lerPessoas(raiz)[t.pessoa]?.dono === true ? comTarefas({ ...t, desde: agora(), rotina: { id: rotina, nome: nomeDaRotina, pedido } }) : {});
  // The gateway hook finds the Telegram bridge port and token here (estado/canal-interno.json, 0600).
  servidor.on('listening', () => { try { const { port, address } = servidor.address(); abrirCanalInterno(raiz, port, tokenDoCanal, address); } catch (e) { console.error(`Painel: a ponte do Telegram não abriu: ${e?.message ?? e}`); } });
  servidor.guardarBilhete = bilhetes.guardar;
  servidor.buscasDaProspeccao = buscasDaProspeccao;
  // This process's agent notice: routines in chat notify by the same grouping window as the chat and card.
  servidor.avisarAgente = avisoDeAgente.avisar;
  // Plain text to the owner: through the agent's bot, or the main one when it has none.
  servidor.telegramDoAgente = async (pessoa, agente, texto) => { if (!(await peloBotDoAgente(pessoa, agente, texto, { cru: true }))) await enviosDoMotor(raiz, { ambiente: env ?? process.env }).enviarAoDono(texto, { cru: true }); };
  // The runner of the open source agent, set when the background work starts.
  servidor.openSource = null;
  // The event routines executor (iniciar) uses the same database and request registry as the dashboard.
  servidor.abrirBanco = typeof banco === 'function' ? banco : async () => banco;
  servidor.aprovacoes = aprovacoes;
  // Voice: closes the open calls (and the gateway connection) when the dashboard stops. The deploy SIGTERM calls this directly.
  servidor.on('close', () => { voz.encerrarTodas().catch(() => {}); });
  servidor.encerrarVoz = () => voz.encerrarTodas().catch(() => {});
  // The account use read alone while there is use (usage-reading.mjs); iniciar() calls the tick once per minute.
  const OPENCODE = 'opencode:go'; // ':' does not fit in an account name
  servidor.leituraDoUso = criarLeituraDoUso({
    emUso: usoRecente.emUso, agora,
    contas: async () => {
      const oc = limitesProvedores.opencode?.(), doClaude = terminalLigado() ? await claudeCode.contas() : [];
      return [...doClaude.map((c) => ({ id: c.nome, lidoEm: c.limites?.lidoEm, logada: c.estado === 'logado' })), ...(oc ? [{ id: OPENCODE, lidoEm: oc.lidoEm, logada: true }] : [])];
    },
    ler: (id) => (id === OPENCODE ? limitesProvedores.ler({ atualizar: true, claudeLigado: false }) : claudeCode.atualizarLimites(id)),
  });
  // On start (iniciar), after stopping claude's orphan scopes: resumes the chat turns the previous dashboard left midway.
  servidor.retomarChat = () => retomada.retomar();
  return servidor;
}

const OCUPADA = 'Esta conversa ainda está respondendo. Aguarde ou abra outra.';
const RETOMANDO = 'Esta conversa ainda está respondendo: o painel reiniciou e está retomando a resposta. Aguarde.';
// Stop of a resumed turn still running on the gateway: stopping the CLI scope (agent.mjs) sends SIGTERM to the CLI, which aborts the
// turn on the gateway. Only the name the dashboard gives (brain-chat-<uuid>), only on linux.
function pararScopeDoChat(unidade) {
  if (process.platform !== 'linux' || !/^brain-chat-[0-9a-f-]{36}$/.test(String(unidade))) return Promise.resolve();
  return new Promise((ok) => execFile('systemctl', ['--user', 'stop', `${unidade}.scope`], { timeout: 10_000 }, () => ok()));
}

// Where the dashboard listens. Default loopback; PAINEL_HOST=0.0.0.0 (or the home network IP) opens to the local network.
// Outside loopback access is plain http: the cookie has no Secure and CSRF accepts only Origin equal to the request Host.
export function hospedeDoPainel(env = process.env) {
  const host = String(env.PAINEL_HOST ?? '').trim();
  if (!host) return '127.0.0.1';
  if (!isIP(host)) throw new Error('PAINEL_HOST inválido');
  // With PAINEL_DOMINIO the dashboard is public through the tunnel + Access, which arrives by loopback: listening on the network would bypass Access.
  // In the container that is compose.yml's role, which publishes the port only to the machine itself; on loopback it would not arrive here.
  if (env.BRAIN_SUPERVISOR === 'docker') return host;
  if (String(env.PAINEL_DOMINIO ?? '').trim() && !['127.0.0.1', '::1'].includes(host)) throw new Error('PAINEL_HOST fora do loopback com PAINEL_DOMINIO: o painel público só escuta em 127.0.0.1');
  return host;
}

function iniciar() {
  try {
    const porta = Number(process.env.PAINEL_PORT || 8787);
    if (!Number.isInteger(porta) || porta < 1 || porta > 65535) throw new Error();
    const raizDoPainel = raizDoWorkspace();
    // The database is one for the dashboard and the Prospecting agent chat (which opens the MCP token run); the port is the real one,
    // the one the MCP uses on loopback.
    const banco = bancoPreguicoso({ raiz: raizDoPainel, env: process.env });
    // Conversation history in the database: a session the engine lost restarts with the last messages (conversation-history.mjs).
    const conversasDoBanco = criarConversas(banco);
    const historico = (pessoa, id, opcoes) => conversasDoBanco.historico(pessoa, id, opcoes);
    // The `claude` slots and the line for tests and browser: one of each for the whole dashboard, sized by this computer (capacity.mjs).
    const { vagas, vez } = criarCapacidade({ banco: { consultar: async (...a) => (await banco()).consultar(...a) }, env: process.env });
    const claudeCode = criarClaudeCode({ raiz: raizDoPainel, env: process.env, estadoPassos: () => estadoDoOpenClaw(), vagas, vez, prospeccao: { banco: bancoDaProspeccao(banco), porta }, historico, openSource: () => servidor.openSource });
    let ocupacao = null;
    try { ocupacao = criarOcupacao(arquivoDoMarcador(pastaDeEstado(raizDoPainel)), { limparJa: false }); } catch { /* outside git: no automatic deploy to hold */ }
    const validador = criarValidador({ raiz: raizDoPainel });
    const servidor = criarServidor({
      raiz: raizDoPainel,
      ocupacao,
      senha: process.env.PAINEL_SENHA,
      conferirTelegram: true,
      conferirWhatsapp: true,
      // Where the per-person use of the "consumption" block comes from: this profile's OpenClaw state folder.
      estadoOpenClaw: estadoDoOpenClaw(),
      claudeCode,
      vez,
      agente: criarAgente({ raiz: raizDoPainel, historico }),
      conversas: conversasDoBanco,
      banco,
      recomecarSessoes: () => cuidarDasSessoesPeloGateway(raizDoPainel, { so: 'recomecar', chamar: chamarGateway(raizDoPainel), registro: registroNoBanco(banco) })(Date.now()),
      // Saving an agent validates the gateway config in an open validator (ops/operations/validator.mjs), not through the CLI each time.
      validador,
    });
    servidor.on('close', () => validador.parar());
    // The background work belongs to a single dashboard per database (ops/common/single-dashboard.mjs): a copy a card or a person opens with the
    // same database shows the screens and reopens no card, routine or conversation. Starts when the database answers.
    let pararRespostas = null;
    const comecarFundo = () => quandoForOPainel(() => {
      // Common chat turns the restart cut (resume-chat.mjs): after pararEscoposOrfaos, no old claude touches the
      // worktree while the conversation runs again.
      servidor.retomarChat().catch((e) => console.error(`Painel: o chat não retomou: ${e?.message ?? e}`));
      // Claude Code conversation worktrees idle for 7 days leave (the branch stays).
      claudeCode.limpar().catch(() => {});
      setInterval(() => claudeCode.limpar().catch(() => {}), 6 * 3600_000).unref();
      // The temporary folders a dashboard that crashed left (ops/common/temporary.mjs). A little later, so the pipeline has already killed what
      // survived with it; again every 6 h, for what was locked.
      const varrer = () => varrerTemporarias().then((n) => { if (n) console.log(`Painel: ${n} pasta(s) temporária(s) que tinham sobrado saíram.`); }).catch(() => {});
      setTimeout(varrer, 20_000).unref();
      setInterval(varrer, 6 * 3600_000).unref();
      // With Claude or OpenCode in use, each account's use is read every 10 minutes (usage-reading.mjs).
      setInterval(() => servidor.leituraDoUso.tique(), 60_000).unref();
      // Pipeline (desenvolvedor module): the orphan scopes already stopped above; only then recuperar reopens the stages, and only then
      // the dispatcher starts (at once, with the network clock). Closing the server stops both.
      if (servidor.esteira) {
        servidor.on('close', ligarEsteira(servidor.esteira, raizDoPainel));
      }
      // Prospecting: a search the restart cut becomes interrupted and its container leaves.
      // And the chat run left `rodando` died with the process: closes, otherwise the agent locks on 409 and the token would stay alive.
      if (moduloLigado('prospeccao', raizDoPainel)) {
        // Response round: the service writes `na-fila` + NOTIFY and the executor runs the restricted claude here, in the dashboard slot.
        // Only after closing what was left `rodando`: the one `na-fila` stays in the queue.
        const executorDeRespostas = criarExecutorDeRespostas({ raiz: raizDoPainel, banco: bancoDaProspeccao(banco), vagas: claudeCode.vagas, porta, rodar: (pedido) => claudeCode.usoRecente.durante(() => rodarDoClaude(pedido)), env: process.env, bin: BINARIO(process.env) });
        pararRespostas = () => executorDeRespostas.parar().catch(() => {});
        recuperarExecucoes(bancoDaProspeccao(banco)).catch((e) => console.error(`Painel: as execuções da prospecção não se recuperaram: ${e?.message ?? e}`)).then(() => executorDeRespostas.iniciar());
      }
      // The open source agent: reads GitHub and rehearses its answers (ops/open-source/runner.mjs). With the module off it does nothing.
      servidor.openSource = createOpenSourceRunner({
        raiz: raizDoPainel, store: createOpenSourceStore(bancoDaProspeccao(banco)), conversations: criarConversas(banco), approvals: servidor.aprovacoes, slots: claudeCode.vagas, port: () => servidor.address()?.port, bin: BINARIO(process.env),
        run: (pedido) => claudeCode.usoRecente.durante(() => rodarDoClaude(pedido)), notify: servidor.avisarAgente, sendTelegram: servidor.telegramDoAgente, say: (m) => console.error(`Painel: ${m}`),
      });
      servidor.openSource.start();
      servidor.buscasDaProspeccao?.recuperar().catch((e) => console.error(`Painel: as buscas da prospecção não se recuperaram: ${e?.message ?? e}`));
      // Scheduled routine of an agent that converses on Claude Code (the pipeline and Prospecting ones): the timer opens the conversation and
      // queues the item; here it runs on Claude Code, in that conversation, like a chat message (ops/routines/in-chat.mjs).
      // One item at a time, every 30 s. Without routines of these agents, the tick does not query the database.
      {
        const rotinasNoChat = criarRotinasNoChat({
          raiz: raizDoPainel, fila: filaNoBanco(servidor.abrirBanco), conversas: criarConversas(banco), claudeCode,
          enviar: entregaDoAmbiente(raizDoPainel, { ambiente: process.env }), durante: (fn) => (ocupacao ? ocupacao.durante(fn) : fn()), avisar: servidor.avisarAgente, tarefas: servidor.tarefasDaRotina,
        });
        let relogioNoChat = null, noChatFechado = false;
        servidor.on('close', () => { noChatFechado = true; clearInterval(relogioNoChat); });
        Promise.resolve().then(() => rotinasNoChat.recuperar()).catch((e) => console.error(`Painel: as rotinas no chat não recuperaram: ${e?.message ?? e}`)).then(() => {
          if (noChatFechado) return;
          relogioNoChat = setInterval(() => { rotinasNoChat.tique().catch((e) => console.error(`Painel: rotina no chat falhou: ${e?.message ?? e}`)); }, 30_000);
          relogioNoChat.unref();
        });
      }
      // Replies from before the Monitor screen existed go in once, slowly, after the dashboard settles.
      const importar = setTimeout(() => { importarPassos({ raiz: raizDoPainel, consultar: async (...a) => (await banco()).consultar(...a) }).catch((e) => console.error(`Painel: as respostas antigas não entraram no Monitor: ${e?.message ?? e}`)); }, 20_000);
      importar.unref();
      servidor.on('close', () => clearTimeout(importar));
      // Event routines with the claude-code executor: only with the module on at start; off, nothing is created. recuperar
      // returns to the queue what died with the previous process and only then the 60 s clock starts. One item at a time.
      if (moduloLigado('rotinasEvento', raizDoPainel)) {
        const executorRotinas = criarExecutorDeRotinas({
          raiz: raizDoPainel, fila: filaNoBanco(servidor.abrirBanco), claudeCode, esteira: servidor.esteira, registro: servidor.aprovacoes, github: criarGitHub(),
          enviarAoDono: (texto, opcoes) => enviosDoMotor(raizDoPainel, { ambiente: process.env }).enviarAoDono(texto, opcoes),
        });
        let relogioRotinas = null, rotinasFechadas = false;
        servidor.on('close', () => { rotinasFechadas = true; clearInterval(relogioRotinas); });
        Promise.resolve().then(() => executorRotinas.recuperar()).catch((e) => console.error(`Painel: as rotinas por evento não recuperaram: ${e?.message ?? e}`)).then(() => {
          if (rotinasFechadas) return;
          relogioRotinas = setInterval(() => { executorRotinas.tique().catch(() => {}); }, 60_000);
          relogioRotinas.unref();
        });
      }
    }, { raiz: raizDoPainel });
    // Nothing touching what is already running happens before the port belongs to this process: with the port taken, whoever is on it is the
    // real dashboard, with its conversations and marker. `listening` comes before any request.
    let soltarFundo = null;
    servidor.on('close', () => soltarFundo?.());
    servidor.once('listening', () => {
      // A `claude` scope survives a dashboard restart: on start every one that exists is an orphan.
      const { parados } = pararEscoposOrfaos({ prefixoUnits: lerCliente(raizDoPainel).prefixoUnits });
      if (parados > 0) console.log(`Painel: ${parados} scope(s) de claude órfão(s) parado(s).`);
      try { ocupacao?.limpar(); } catch { /* without erasing the leftover the deploy just waits for nothing */ }
      soltarFundo = comecarFundo();
      servidor.apps?.iniciar();
    });
    servidor.on('error', (e) => {
      if (servidor.listening) return console.error(`Painel: erro no servidor: ${e?.message ?? e}`);
      console.error(`Painel: não foi possível abrir a porta local (${e?.code ?? 'erro'}).`);
      process.exit(1);
    });
    // Deploy (systemd) sends SIGTERM: closes the voice calls before exiting, so Google does not continue the session.
    const encerrar = () => {
      servidor.encerrarVoz?.();
      // Cuts the running response round (becomes `interrompida`) before exiting.
      Promise.allSettled([pararRespostas?.(), servidor.openSource?.stop(), servidor.apps?.encerrar()]).finally(() => servidor.close(() => process.exit(0)));
      setTimeout(() => process.exit(0), 10_000).unref();
    };
    // A promise without `catch` anywhere would bring down the dashboard with all the conversations: it goes to the log.
    process.on('unhandledRejection', (e) => console.error(`Painel: promessa sem tratamento: ${e?.stack ?? e}`));
    process.once('SIGTERM', encerrar);
    process.once('SIGINT', encerrar);
    // The desktop app sends by standard input the hash of each ticket it will use (desktop/local/supervisor.mjs, `enviar`). Only in the app: on
    // Linux another process of the same user would write to it through /proc.
    if (process.env.BRAIN_SUPERVISOR === 'desktop') aCadaLinha(process.stdin, (linha) => { try { servidor.guardarBilhete(JSON.parse(linha).bilhete); } catch { /* not ours */ } }).catch(() => {});
    const host = hospedeDoPainel();
    servidor.listen(porta, host, () => console.log(`Painel local em http://${host}:${porta}`));
  } catch {
    console.error('Painel: crie a senha com "node ops/people/password.mjs definir <pessoa>" (ou defina PAINEL_SENHA) e use uma PAINEL_PORT válida e, se definir, um PAINEL_HOST que seja um IP (0.0.0.0 para a rede de casa; com PAINEL_DOMINIO só 127.0.0.1).');
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) iniciar();
