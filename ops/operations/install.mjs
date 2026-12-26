#!/usr/bin/env node
// Installs the brain on the computer of whoever will use it: checks prerequisites, puts OpenClaw in the engine, creates the workspace,
// starts the database, validates the gateway config, registers the services and waits for everything to answer. Whoever runs is usually a
// code agent, without a terminal: no step waits for typing, and each stop has its own code (SAIDA).
// Running again continues from where it stopped and deletes or regenerates nothing.
//
// Usage:
//   node ops/operations/install.mjs [--workspace <folder>] [--dono <name>] [--desenvolvedor sim|nao]
//       workspace: the last one on this engine, otherwise ~/brain; owner: the last one, otherwise the git name
//       desenvolvedor: the person's answer about the Developer, which runs commands on this computer. Only on a new installation; without it the
//       question shows in the terminal, and with nobody to see it the Developer stays off (terminal.mjs turns it on later)
//   node ops/operations/install.mjs senha      asks for the dashboard password, without echo; only in the person's terminal
//   node ops/operations/install.mjs --atualizar      takes the engine to the stable tag, applies and restarts the gateway and dashboard
//   node ops/operations/install.mjs --desinstalar    removes the services and ~/.openclaw-<profile> and stops the database; data stays
//       --apagar-dados: also deletes the workspace, the database volume and instalacao.json; asks confirmation in the terminal
//
// Exit: the SAIDA codes (--atualizar and --desinstalar only use 0 and 1); in `senha` and in --desinstalar --apagar-dados,
// 2 is also "no terminal" and 130 is Ctrl-C (the message says which); 130 is Ctrl-C on a question of the installation too.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { CONECTE_UM_MODELO, lerModelo, modeloDoConectado, provedoresConectados, salvarModelo } from "../agent/model.mjs";
import { comNaFrenteDoPath } from "../common/local-environment.mjs";
import { arquivoModelo } from "../common/paths.mjs";
import { lerJson } from "../common/util.mjs";
import { lerCliente } from "../common/client.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { mascarar, segredosDoEnv, segredosDoProcesso } from "../common/mask.mjs";
import { lerInstalacao, raizDoMotor } from "../common/roots.mjs";
import { SAIDA_CANCELADO, SAIDA_SEM_TERMINAL, perguntarNaTela } from "../common/terminal.mjs";
import { lerSenhas, pedirSenhaNova } from "../people/password.mjs";
import { MAX_SAIDA, SAIDA, SEM_INSTALACAO, ambienteDaInstalacao, ateDarCerto, bancoDoWorkspace, dormirDeVerdade } from "./install-common.mjs";
import { donoDoBancoNoDocker, exigirBancoDaqui, exigirNomesDaqui, exigirNomesGravados, mesmaPasta, recusaDaPasta, USE_OUTROS_NOMES } from "./install-owners.mjs";
import { atualizar, desinstalar } from "./install-maintenance.mjs";
import { idiomaDoInstalador, terminalNoIdioma } from "./install-language.mjs";
import { conferirRequisitos } from "./install-requirements.mjs";
import { descreverRuntime, instalarRuntime, pastaDoRuntime, runtimeEmDia, versaoFixa } from "./install-runtime.mjs";
import {
  FaltaIdentidade, MODELO_WORKSPACE, anotarPastaDeAntes, copiarModelo, donoDaInstalacao, exigirMesmoWorkspace, garantirGit, gravarInstalacao, identidadeDoGit, instalacaoNova, prepararEnv, primeiroCommit, registrarDono,
} from "./install-workspace.mjs";
import { gravarTerminal } from "./terminal.mjs";
import { CONJUNTO_LOCAL, acharBash, instalar as instalarServicos, registros as registrosDosServicos } from "./service.mjs";

export { SAIDA, bancoDoWorkspace };
export const FALTA_SENHA = "falta a senha: rode `node ops/operations/install.mjs senha` no seu terminal e depois rode o instalar de novo";

const LINHAS_DO_ERRO = 20;
const TETO_CONFIG_MS = 180_000;

// `valor` within the deadline, or false if it fails or does not arrive.
async function noPrazo(valor, ms) {
  let relogio;
  const acabou = new Promise((ok) => { relogio = setTimeout(ok, ms, false); });
  try { return await Promise.race([valor.catch(() => false), acabou]); } finally { clearTimeout(relogio); }
}

// Generates the gateway config in this installation's profile and checks it with the engine's OpenClaw. Returns the process result.
export function validarConfigDoGateway(workspace, { motor = raizDoMotor(), executar = spawnSync, node = process.execPath, ambiente = process.env, bash = acharBash({ ambiente }) } = {}) {
  const script = join(motor, "ops", "agent", "gateway.sh").split(sep).join("/");
  const env = comNaFrenteDoPath(ambienteDaInstalacao(workspace, { motor, ambiente }), [dirname(node)]);
  return executar(bash, [script, "config", "validate"], { cwd: workspace, env, encoding: "utf8", timeout: TETO_CONFIG_MS, maxBuffer: MAX_SAIDA, windowsHide: true });
}

// Up means the gateway says ready (the port opens up to 1 minute before), the dashboard answers and the database serves, in the same run.
export async function esperarSaude({ portaGateway, portaPainel, bancoOk, buscar = fetch, dormir = dormirDeVerdade, limiteMs = 240_000, passoMs = 3_000, tetoMs = 5_000 }) {
  const pedir = (porta, caminho) => buscar(`http://127.0.0.1:${porta}${caminho}`, { signal: AbortSignal.timeout(tetoMs) });
  const partes = {
    gateway: async () => (await (await pedir(portaGateway, "/readyz")).json()).ready === true,
    painel: async () => (await pedir(portaPainel, "/saude")).status === 200,
    banco: async () => bancoOk(),
  };
  let falta = [];
  const deu = await ateDarCerto(async () => {
    const respostas = await Promise.all(Object.entries(partes).map(async ([nome, conferir]) => [nome, await noPrazo(conferir(), tetoMs)]));
    falta = respostas.filter(([, ok]) => !ok).map(([nome]) => nome);
    return falta.length === 0;
  }, { limiteMs, passoMs, dormir });
  return deu ? { ok: true } : { ok: false, falta };
}

const PERGUNTA_DO_DESENVOLVEDOR = "Quer usar o Desenvolvedor? Recomendado. Com ele ligado, a Revy e o Desenvolvedor rodam comandos e leem e mudam arquivos neste computador, sem pedir um sim para cada comando. [S/n, Enter = sim] ";
const SIM = ["", "s", "sim", "y", "yes"], NAO = ["n", "nao", "não", "no"], VEZES = 3;
// true, false, or null if it is neither. "" is a yes only for who saw the question: the flag refuses it before.
const simOuNao = (texto) => { const r = String(texto).trim().toLowerCase(); return SIM.includes(r) ? true : NAO.includes(r) ? false : null; };

// On a new installation the person decides about the Developer, once: the flag brings their answer, otherwise the question on the screen. Yes turns on the
// terminal and the Developer module (its tasks chat is already on without a key). With nobody to answer it is off, and written: a file without the key
// counts as on (ops/common/client.mjs), and that is not an answer.
async function escolherDesenvolvedor(ws, { nova, desenvolvedor, visivel, perguntar = perguntarNaTela, log }) {
  if (!nova) {
    if (desenvolvedor !== undefined && desenvolvedor !== (lerCliente(ws).terminal === true)) log("o --desenvolvedor só vale na primeira instalação: não mudei a escolha deste workspace");
    return;
  }
  const escrito = lerJson(join(ws, "config", "cliente.json"));
  let resposta = desenvolvedor ?? null;
  // A cliente.json the person wrote before installing, already with the terminal on, is an answer.
  if (resposta === null && escrito?.terminal === true) return;
  if (resposta === null && visivel) {
    for (let i = 0; i < VEZES && resposta === null; i++) {
      const dito = await perguntar(PERGUNTA_DO_DESENVOLVEDOR);
      if (dito == null) break;
      resposta = simOuNao(dito);
    }
  }
  if (resposta === null && escrito?.terminal === false) return;
  gravarTerminal(ws, resposta === true, resposta ? { modulos: { ...escrito?.modulos, desenvolvedor: true } } : {});
}

// Template workspace, git, owner, installation state, .env and first commit. Returns the owner and ports.
async function prepararWorkspace(ws, { motor, modelo, git, terminal, visivel, perguntar, livre, dono, desenvolvedor, log }) {
  anotarPastaDeAntes(motor, ws);
  copiarModelo(ws, { modelo });
  garantirGit(ws, { git });
  log(`workspace: ${ws}`);
  const identidade = await identidadeDoGit(ws, { git, terminal, perguntar });
  // Running again without --dono keeps the stored owner. It is this workspace's: exigirMesmoWorkspace already passed.
  const slug = registrarDono(ws, donoDaInstalacao({ dono: dono ?? lerInstalacao({ motor })?.dono, nomeGit: identidade.nome }));
  // Before the state of the installation: from there on it is not new, and nothing asks again.
  await escolherDesenvolvedor(ws, { nova: instalacaoNova(motor, ws), desenvolvedor, visivel, perguntar, log });
  gravarInstalacao(motor, { workspace: ws, dono: slug });
  log(`dono: ${slug}`);
  const { gerados, portas, avisos } = await prepararEnv(ws, { livre });
  log(gerados.length ? `.env: gerei ${gerados.join(", ")}` : ".env: nada a gerar");
  for (const aviso of avisos) log(`aviso: ${aviso}`);
  log(`portas: gateway ${portas.gateway}, painel ${portas.painel}, banco ${portas.banco}`);
  primeiroCommit(ws, { git, identidade });
  return { dono: slug, portas };
}

// The already chosen model stays; without a choice, stores that of the connected provider. Returns the primary, or null without any.
function modeloInicial(ws) {
  if (existsSync(arquivoModelo(ws))) return lerModelo(ws).primary;
  const escolha = modeloDoConectado(lerVariaveis(ws));
  return escolha ? salvarModelo(ws, escolha).primary : null;
}

// The end of what gateway.sh said, already masked; if it said nothing, the code.
function fimDaSaida(r, limpar) {
  const saida = [r.stdout, r.stderr].map((s) => String(s ?? "").trimEnd()).filter(Boolean).join("\n");
  if (!saida) return `gateway.sh config validate falhou sem dizer nada (${r.error?.code ?? r.status})`;
  return limpar(saida).split(/\r?\n/).slice(-LINHAS_DO_ERRO).join("\n");
}

// The options the person passed, to repeat: at this point nothing was written, and without them the next run would use the default.
function mesmasOpcoes({ ws, workspace, dono, desenvolvedor }) {
  const opcoes = [workspace !== undefined && `--workspace "${ws}"`, dono !== undefined && `--dono "${dono}"`, desenvolvedor !== undefined && `--desenvolvedor ${desenvolvedor ? "sim" : "nao"}`].filter(Boolean);
  return opcoes.length ? ` com as mesmas opções: ${opcoes.join(" ")}` : "";
}

// The whole installation. Returns a SAIDA code and never throws: what fails becomes a line without secret.
export async function instalar({ workspace, dono, desenvolvedor } = {}, dep = {}) {
  const { motor = raizDoMotor(), modelo, casa = homedir(), git, terminal = process.stdin.isTTY, visivel = terminal && process.stdout.isTTY, perguntar, executar = spawnSync, livre, log = console.log, erro = console.error } = dep;
  const {
    requisitos = () => conferirRequisitos({ executar }),
    runtime = (opcoes) => instalarRuntime({ motor, executar, ...opcoes }),
    banco: abrirDoWorkspace = (alvo) => bancoDoWorkspace(alvo, { motor, executar }),
    validarConfig = (alvo) => validarConfigDoGateway(alvo, { motor, executar }),
    servicos = instalarServicos,
    registros = registrosDosServicos,
    donoDoBanco = (projeto) => donoDoBancoNoDocker(projeto, { executar }),
    esperar = esperarSaude,
  } = dep;
  const ws = resolve(workspace ?? lerInstalacao({ motor })?.workspace ?? join(casa, "brain"));
  const limpar = (texto) => mascarar(texto, [...segredosDoEnv(join(ws, ".env")), ...segredosDoProcesso()]);
  try {
    // Before anything, so as not to leave a folder half done. A new workspace gets the template names.
    exigirMesmoWorkspace(motor, ws);
    const recusa = recusaDaPasta(motor, ws, { casa });
    if (recusa) {
      erro(recusa);
      return SAIDA.uso;
    }
    const nomesDe = existsSync(join(ws, "config", "cliente.json")) ? ws : (modelo ?? MODELO_WORKSPACE);
    // Changing name only after uninstalling, and the database one not even then: the volume with the data has the old name.
    const instalacao = lerInstalacao({ motor });
    exigirNomesGravados(instalacao, nomesDe, { ws, campos: instalacao?.desinstalado ? ["local", "projetoBanco"] : undefined, depois: "rode de novo; para trocar de nome, depois disso rode node ops/operations/install.mjs --desinstalar" });
    if (nomesDe === ws && lerCliente(ws).local !== true) {
      throw new Error(`${join(ws, "config", "cliente.json")} não tem "local": true, e este instalador só faz instalação local. Não mexi em nada. ${USE_OUTROS_NOMES}`);
    }
    const jaRegistrados = exigirNomesDaqui(nomesDe, { motor, ws, casa, registros, instalando: true });

    const { faltas, avisos } = requisitos();
    if (faltas.length) {
      for (const { item, como } of faltas) erro(`falta ${item}: ${como}`);
      return SAIDA.faltaRequisito;
    }
    log("requisitos: ok");
    for (const aviso of avisos) log(`aviso: ${aviso}`);
    exigirBancoDaqui(nomesDe, { motor, ws, donoDoBanco, instalando: true }); // needs Docker, checked above

    // With an update cut midway, the runtime and node_modules may be half done: the update knows how to finish.
    const inacabada = instalacao?.atualizando === true;
    if (!inacabada) {
      // On Windows a file in use is not replaced, and elsewhere the gateway would be left with half the new version.
      if (jaRegistrados.some((r) => r.motor && mesmaPasta(r.motor, motor)) && !runtimeEmDia(motor)) {
        const qual = descreverRuntime(motor);
        erro(`o OpenClaw deste motor está ${qual === "ausente" ? qual : `na versão ${qual}`}, e o certo é ${versaoFixa(motor)}; os serviços estão registrados e podem estar usando a pasta. Não troquei nada: rode node ops/operations/install.mjs --atualizar, que faz a troca e reinicia os serviços`);
        return SAIDA.erro;
      }
      const feito = runtime();
      log(`OpenClaw ${versaoFixa(motor)}: ${feito === "instalado" ? `instalado em ${pastaDoRuntime(motor)}` : "em dia"}`);
    }

    const { dono: slug, portas } = await prepararWorkspace(ws, { motor, modelo, git, terminal, visivel, perguntar, livre, dono, desenvolvedor, log });

    const banco = abrirDoWorkspace(ws);
    if (inacabada) {
      log("a atualização de antes parou no meio: termino ela primeiro");
      const migrar = async () => { await banco.subir(); await banco.migrar(); }; // the database may be stopped
      const codigo = await atualizar({ ...dep, peloInstalar: true, banco: () => ({ migrar }) });
      if (codigo !== SAIDA.ok) return codigo;
    }
    log("banco: subindo (na primeira vez baixa a imagem e leva alguns minutos)...");
    await banco.subir();
    await banco.migrar();
    log("banco: de pé e migrado");

    log(`modelo: ${modeloInicial(ws) ?? "nenhum conectado ainda"}`);

    const config = validarConfig(ws);
    if (config.status !== 0) {
      erro("config do gateway: recusada; as últimas linhas:");
      erro(fimDaSaida(config, limpar));
      return SAIDA.configInvalida;
    }
    log("config do gateway: válida");

    if (!Object.hasOwn(lerSenhas(ws), slug)) {
      erro(FALTA_SENHA);
      return SAIDA.faltaSenha;
    }

    const registrados = servicos({ raiz: ws, motor });
    const { prefixoUnits } = lerCliente(ws);
    log(`serviços: ${CONJUNTO_LOCAL.map((nome) => prefixoUnits + nome).join(", ")}`);
    for (const aviso of registrados.avisos) log(`aviso: ${aviso}`);

    log("esperando o gateway ficar pronto (leva de 1 a 2 minutos)...");
    const pronto = await esperar({ portaGateway: portas.gateway, portaPainel: portas.painel, bancoOk: banco.saude });
    if (!pronto.ok) {
      erro(`não ficou de pé: ${pronto.falta.join(", ")}; veja ${join(ws, ".git", "brain-servico-gateway.log")}`);
      return SAIDA.semSaude;
    }
    log(`pronto: painel em http://127.0.0.1:${portas.painel} (usuário ${slug})`);
    if (!provedoresConectados(lerVariaveis(ws)).length) log(CONECTE_UM_MODELO);
    const { terminal: ligado, modulos } = lerCliente(ws);
    if (modulos.desenvolvedor) log(ligado ? "Desenvolvedor: ligado; a Revy e ele rodam comandos e leem e mudam arquivos neste computador" : "Desenvolvedor: desligado. Para ligar: node ops/operations/terminal.mjs ligar");
    return SAIDA.ok;
  } catch (e) {
    if (e instanceof FaltaIdentidade) {
      erro(e.message + mesmasOpcoes({ ws, workspace, dono, desenvolvedor }));
      return SAIDA.faltaIdentidade;
    }
    erro(limpar(e.message));
    return e.codigo === "CANCELADO" ? SAIDA_CANCELADO : SAIDA.erro;
  }
}

// Asks for the dashboard password for this installation's owner. Without a terminal or with Ctrl-C, the `ler` error rises with its code.
export async function definirSenhaDaInstalacao({ motor = raizDoMotor(), ler, log = console.log } = {}) {
  const instalacao = lerInstalacao({ motor });
  if (!instalacao) throw new Error(SEM_INSTALACAO);
  await pedirSenhaNova(instalacao.workspace, instalacao.dono, { ler });
  log(`senha de ${instalacao.dono} gravada; agora rode o instalar de novo`);
}

// ---- command line ----

const USO = `uso: node ops/operations/install.mjs [--workspace <pasta>] [--dono <nome>] [--desenvolvedor sim|nao]
     node ops/operations/install.mjs senha
     node ops/operations/install.mjs --atualizar
     node ops/operations/install.mjs --desinstalar [--apagar-dados]`;

// What the command line asked: { acao, ...opcoes }, or null if it is none of the forms in USO.
function lerArgumentos(argv) {
  let lido;
  try {
    lido = parseArgs({
      args: argv, allowPositionals: true,
      options: { workspace: { type: "string" }, dono: { type: "string" }, desenvolvedor: { type: "string" }, atualizar: { type: "boolean" }, desinstalar: { type: "boolean" }, "apagar-dados": { type: "boolean" } },
    });
  } catch {
    return null;
  }
  const { values, positionals } = lido;
  const forma = [...positionals, ...Object.keys(values).sort().map((nome) => `--${nome}`)].join(" ");
  if (forma === "senha") return { acao: "senha" };
  if (forma === "--atualizar") return { acao: "atualizar" };
  if (["--desinstalar", "--apagar-dados --desinstalar"].includes(forma)) return { acao: "desinstalar", apagarDados: values["apagar-dados"] === true };
  if (positionals.length || Object.keys(values).some((nome) => !["workspace", "dono", "desenvolvedor"].includes(nome))) return null;
  // An empty value is a shell variable that did not exist; "" would become the current folder.
  if ([values.workspace, values.dono, values.desenvolvedor].some((v) => v !== undefined && !v.trim())) return null;
  const desenvolvedor = values.desenvolvedor === undefined ? undefined : simOuNao(values.desenvolvedor);
  if (desenvolvedor === null) return null;
  return { acao: "instalar", workspace: values.workspace, dono: values.dono, desenvolvedor };
}

async function senhaPeloTerminal(dep) {
  const { erro = console.error } = dep;
  try {
    await definirSenhaDaInstalacao(dep);
    return SAIDA.ok;
  } catch (e) {
    if (e.codigo === "SEM_TERMINAL") {
      erro("sem terminal: rode `node ops/operations/install.mjs senha` no seu terminal; a senha é pedida sem eco");
      return SAIDA_SEM_TERMINAL;
    }
    erro(e.message);
    return e.codigo === "CANCELADO" ? SAIDA_CANCELADO : SAIDA.erro;
  }
}

export async function principal(argv, dep = {}) {
  const { erro = console.error } = dep;
  const pedido = lerArgumentos(argv);
  if (pedido?.acao === "instalar") return instalar(pedido, dep);
  if (pedido?.acao === "senha") return senhaPeloTerminal(dep);
  if (pedido?.acao === "atualizar") return atualizar(dep);
  if (pedido?.acao === "desinstalar") return desinstalar(pedido, dep);
  erro(USO);
  return SAIDA.uso;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  // Only on the command line does the output change language.
  const argv = process.argv.slice(2), ws = lerArgumentos(argv)?.workspace ?? lerInstalacao()?.workspace ?? join(homedir(), "brain");
  process.exitCode = await principal(argv, terminalNoIdioma(idiomaDoInstalador(resolve(ws))));
}
