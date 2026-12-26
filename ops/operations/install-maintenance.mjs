// --update and --desinstalar of the local installation. The command line is install.mjs's.
import { lerVariaveis } from "../common/env-file.mjs";
import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, parse, resolve } from "node:path";
import { containerDoBanco, lerCliente } from "../common/client.mjs";
import { mascarar, segredosDoEnv, segredosDoProcesso } from "../common/mask.mjs";
import { arquivoDaInstalacao, lerInstalacao, raizDoMotor } from "../common/roots.mjs";
import { SAIDA_CANCELADO, SAIDA_SEM_TERMINAL, lerEscondido } from "../common/terminal.mjs";
import { gravarAtomico, lerJson } from "../common/util.mjs";
import { pastaDoServico as pastaDoWhatsapp } from "../connections/personal-whatsapp/common.mjs";
import { puxarMotor } from "./deploy.mjs";
import { ABRA_O_DOCKER, SAIDA, SEM_INSTALACAO, ambienteDaInstalacao, bancoDoWorkspace, dormirDeVerdade, ultimaLinha } from "./install-common.mjs";
import {
  apagarBancoNaMao, caminhoReal, contem, donoDoBancoNoDocker, donoDoPerfil, exigirBancoDaqui, exigirNomesDaqui, exigirNomesGravados, exigirPastasSeparadas, foraDeAlcance, pastaDoPerfil,
  situacaoDoBanco, temNomesGravados,
} from "./install-owners.mjs";
import { instalarRuntime, pastaDoRuntime, rodarNpm, runtimeEmDia, versaoFixa } from "./install-runtime.mjs";
import { nomesEscritos } from "./install-workspace.mjs";
import {
  CONJUNTO_LOCAL, dentroDeServico, estado as estadoDosServicos, parar as pararServicos, pausar as pausarServicos, registros as registrosDosServicos,
  reiniciar as reiniciarServicos, remover as removerServicos, retomar as retomarServicos, tirarTravaDoGit,
} from "./service.mjs";

const TETO_GIT_MS = 120_000;

// Mask with secrets already read: uninstall deletes the .env along the way.
function mascaraDe(ws) {
  const segredos = [...segredosDoEnv(join(ws, ".env")), ...segredosDoProcesso()];
  return (texto) => mascarar(texto, segredos);
}

// Notes in instalacao.json what was left half done, so the next run continues from there. An undefined field disappears.
function anotarInstalacao(motor, campos) {
  gravarAtomico(arquivoDaInstalacao(motor), JSON.stringify({ ...lerInstalacao({ motor }), ...campos }, null, 2) + "\n");
}

// Throws if the workspace folder is not where it was installed.
function exigirWorkspace(ws) {
  if (foraDeAlcance(ws)) throw new Error(`o workspace ${ws} está num disco que não responde: não mexi em nada. Ligue o disco e rode de novo`);
  if (!existsSync(ws)) {
    throw new Error(`o workspace ${ws} não está mais lá: não mexi em nada. Se você mudou a pasta de lugar, ponha de volta ali e rode de novo; se ela foi apagada de vez, rode node ops/operations/install.mjs, que diz como seguir`);
  }
}

// This installation's cliente.json, with the service and database names written in it and equal to those noted at install.
function clienteDaInstalacao(instalacao) {
  const ws = resolve(instalacao.workspace);
  exigirWorkspace(ws);
  const cliente = lerCliente(ws);
  const nomes = nomesEscritos(ws);
  // Changed names, "local" included, are said field by field; a file that vanished or cannot be read falls to the sentence below.
  if (lerJson(join(ws, "config", "cliente.json"))) exigirNomesGravados(instalacao, ws, { ws });
  if (cliente.local !== true || ["prefixoUnits", "rotuloMac", "projetoBanco"].some((campo) => nomes[campo] === undefined)) {
    throw new Error(`config/cliente.json de ${ws} falta ou não diz quais são os serviços e o banco desta instalação: não mexi em nada. Conserte o arquivo; se ele sumiu, rode node ops/operations/install.mjs, que o recria`);
  }
  return cliente;
}

// git in the engine without credential prompt or endless wait: whoever runs may have no terminal.
const gitDoMotor = (executar) => (args, { cwd }) => {
  const r = executar("git", args, { cwd, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" }, encoding: "utf8", timeout: TETO_GIT_MS, windowsHide: true });
  return { status: r.status ?? 1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};

// Stopping the services from inside one of them (the dashboard chat, an agent command) would take down this process midway.
function exigirDeFora(ws, dentroDe) {
  const servico = dentroDe({ raiz: ws });
  if (servico) throw new Error(`este comando para os serviços e está rodando de dentro de um deles (${servico}): cairia junto, no meio. Não mexi em nada. Rode num terminal seu`);
}

// After stopping the services: one of them may have died in the middle of a commit.
function destravarGit(ws, { tirarTrava, log }) {
  if (tirarTrava({ raiz: ws })) log(`git do workspace: tirei a trava que um serviço deixou ao parar (${join(ws, ".git", "index.lock")})`);
}

// The already pulled code becomes what runs: dependencies, runtime and migrations. `completa` is false when only the runtime may be
// old; `forcar` remakes the runtime without trusting what a cut run left.
async function trocarVersao(ws, { motor, completa, forcar, npm, runtime, abrirDoWorkspace, log }) {
  if (completa) {
    const r = npm(["ci"]);
    if (r.status !== 0) throw new Error(`npm ci falhou (${ultimaLinha(r)}), e sem ele o gateway e o painel podem não abrir`);
    log("npm ci: ok");
  }
  const feito = runtime({ forcar });
  log(`OpenClaw ${versaoFixa(motor)}: ${feito === "instalado" ? `instalado em ${pastaDoRuntime(motor)}` : "em dia"}`);
  if (!completa) return;
  try { await abrirDoWorkspace(ws).migrar(); } catch (e) { throw e.status === 503 ? new Error(`o banco não respondeu; ${ABRA_O_DOCKER}`) : e; }
  log("banco: migrado");
}

// Restarts the gateway and dashboard and, with `parados`, first turns on the tasks pausing turned off. Returns null if everything came back,
// otherwise { nomes, comando, causa } of what did not. Never throws.
async function voltarServicos(ws, { parados, retomar, reiniciar, ambiente }) {
  const servicos = ["gateway", "painel"];
  let desligadas = [];
  let caidos = servicos;
  let causa = "";
  try {
    if (parados) desligadas = retomar({ raiz: ws });
    caidos = (await reiniciar(servicos, { raiz: ws, ambiente })).filter((f) => !f.subiu).map((f) => f.nome);
  } catch (e) {
    causa = `. ${e.message}`;
  }
  const nomes = [...new Set([...desligadas, ...caidos])];
  if (!nomes.length) return null;
  // A disabled task is not turned on by restart; registering again does.
  return desligadas.length ? { nomes, comando: "instalar", verbo: "religou", causa } : { nomes, comando: `reiniciar ${nomes.join(" ")}`, verbo: "reiniciou", causa };
}

const DESINSTALADA = "esta instalação foi desinstalada (--desinstalar), então não atualizei nada. O próximo passo é instalar de novo: rode node ops/operations/install.mjs";

const SEM_SERVICOS = "serviços: nenhum registrado, então nada foi parado nem religado. Para terminar a instalação e registrá-los, rode node ops/operations/install.mjs";

const naoVoltou = ({ nomes, comando, verbo, causa }) => `não ${verbo}: ${nomes.join(", ")}. Rode: node ops/operations/service.mjs ${comando}${causa}`;

// Takes the engine to the `estavel` tag and applies the new version. On Windows the services stop before the swap, because a file in use
// is not replaced, and come back at the end, whether it worked or not. With `peloInstalar`, it is install finishing a cut run, which may
// not have any service yet. Returns a SAIDA code and never throws.
export async function atualizar(dep = {}) {
  const {
    motor = raizDoMotor(), casa = homedir(), plataforma = process.platform, executar = spawnSync, ambiente = process.env, agora = Date.now(), log = console.log, erro = console.error,
    peloInstalar = false,
  } = dep;
  const {
    git = gitDoMotor(executar),
    npm = (args) => rodarNpm(args, { cwd: motor, executar }),
    runtime = (opcoes) => instalarRuntime({ motor, executar, ...opcoes }),
    banco: abrirDoWorkspace = (alvo) => bancoDoWorkspace(alvo, { motor, executar, ambiente }),
    reiniciar = reiniciarServicos, pausar = pausarServicos, retomar = retomarServicos, registros = registrosDosServicos, dentroDe = dentroDeServico, tirarTrava = tirarTravaDoGit,
  } = dep;
  const instalacao = lerInstalacao({ motor });
  if (!instalacao) {
    erro(SEM_INSTALACAO);
    return SAIDA.erro;
  }
  // After --desinstalar the database is stopped and there is no service: the migration would fail with wrong advice. install removes the
  // mark, when it rewrites instalacao.json.
  if (instalacao.desinstalado === true && !peloInstalar) {
    erro(DESINSTALADA);
    return SAIDA.erro;
  }
  const ws = resolve(instalacao.workspace);
  const limpar = mascaraDe(ws);
  const falhar = (frase) => {
    erro(limpar(frase));
    return SAIDA.erro;
  };
  try {
    clienteDaInstalacao(instalacao);
    const registrados = exigirNomesDaqui(ws, { motor, ws, casa, registros });
    const temServicos = registrados.length > 0;
    // Without a service (an unfinished installation, or after --desinstalar) the swap applies the same: there is just nothing to stop and restart.
    const semServicos = () => { if (!temServicos && !peloInstalar) log(SEM_SERVICOS); };
    exigirDeFora(ws, dentroDe);
    const limpo = ambienteDaInstalacao(ws, { motor, ambiente });
    const parar = plataforma === "win32" && temServicos;
    const voltar = async () => temServicos ? voltarServicos(ws, { parados: parar, retomar, reiniciar, ambiente: limpo }) : null;
    // An earlier run stopped midway: the tag may already be pulled with the rest to do, and the tasks disabled. The mark
    // goes in before git, so a cut right after pulling does not pass as "up to date"; if nothing changed, it goes.
    const inacabada = instalacao.atualizando === true;
    anotarInstalacao(motor, { atualizando: true });
    const desmarcar = () => anotarInstalacao(motor, { atualizando: undefined });

    const resultado = puxarMotor({ git: (args) => git(args, { cwd: motor }), gitDir: join(motor, ".git"), canal: "estavel", agora });
    if (resultado !== "puxou" && resultado !== "em-dia") {
      if (!inacabada) desmarcar();
      if (!inacabada || !parar) return falhar(`não atualizei: ${resultado}`);
      const falta = await voltar();
      return falhar(`não atualizei: ${resultado}. ${falta ? `E ${naoVoltou(falta)}` : "Os serviços foram religados"}`);
    }
    log(resultado === "puxou" ? "motor: atualizado para a versão estável" : "motor: já está na versão estável");
    const completa = resultado === "puxou" || inacabada;
    const haTroca = completa || !runtimeEmDia(motor);
    const trocar = () => trocarVersao(ws, { motor, completa, forcar: inacabada, npm, runtime, abrirDoWorkspace, log });
    if (!haTroca) {
      await trocar();
      desmarcar();
      semServicos();
      return SAIDA.ok;
    }

    log(`se esta janela fechar antes do fim, rode node ops/operations/install.mjs --atualizar de novo: ele termina a troca${temServicos ? " e liga os serviços" : ""}`);
    // Ctrl-C takes down npm, but not this process, which still needs to turn the services back on.
    const segurar = () => {};
    process.on("SIGINT", segurar);
    let falha = null;
    let falta = null;
    try {
      try {
        if (parar) {
          pausar({ raiz: ws, ambiente: limpo });
          log("serviços: parados durante a troca");
          destravarGit(ws, { tirarTrava, log });
        }
        await trocar();
      } catch (e) {
        falha = e;
      }
      if (!falha || parar) falta = await voltar();
    } finally {
      process.off("SIGINT", segurar);
    }
    if (falha) {
      const onde = completa ? "o código novo já está no motor, mas a atualização parou" : "a atualização parou";
      const servicos = !parar ? "" : falta ? ` E ${naoVoltou(falta)}.` : " Os serviços foram religados.";
      return falhar(`${onde}: ${falha.message}.${servicos} Depois rode node ops/operations/install.mjs --atualizar de novo`);
    }
    if (falta) return falhar(`o motor está atualizado, mas ${naoVoltou(falta)}`);
    if (temServicos) log("serviços: gateway e painel reiniciados");
    semServicos();
    for (const { rotulo, arquivo } of registrados) if (arquivo) log(`aviso: o arquivo do serviço ${rotulo}, ${arquivo}, está estragado; para refazer, rode node ops/operations/service.mjs instalar`);
    desmarcar();
    return SAIDA.ok;
  } catch (e) {
    return falhar(e.message);
  }
}

// A folder that is a link (or junction): deleting would remove only the link and leave the data, or would go into a folder that is not ours.
function recusarLink(pasta) {
  if (lstatSync(pasta, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`não apago ${pasta}: é um link; tire o link e rode de novo`);
}

// Throws if deleting the workspace would take more than it.
export function exigirApagavel(ws, { motor, casa }) {
  if (!isAbsolute(ws)) throw new Error(`não apago ${ws}: o caminho não é absoluto`);
  recusarLink(resolve(ws));
  const real = caminhoReal(ws);
  if (parse(real).root === real || contem(real, motor) || contem(real, casa)) {
    throw new Error(`não apago ${ws}: é o motor, a sua pasta pessoal, a raiz do disco ou uma pasta que contém um deles; apague à mão o que for do brain`);
  }
}

// Deletes the whole folder. `rm` looks at each entry with lstat: of a link or junction only the link goes. Insists because the process that
// just died and the antivirus hold a file for a moment.
const apagarPasta = (pasta) => rm(pasta, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });

// Removes the services and checks they left. On Windows /End leaves the gateway alive, which holds ~/.openclaw-<profile>: the
// trees die first, and again after, because the scheduler may have restarted one in between.
async function tirarServicos(ws, { motor, casa, plataforma, ambiente, prefixo, parar, remover, estado, dormir }) {
  const limpo = ambienteDaInstalacao(ws, { motor, ambiente });
  const matar = () => { if (plataforma === "win32") parar(CONJUNTO_LOCAL, { raiz: ws, ambiente: limpo }); };
  matar();
  remover({ raiz: ws, casa });
  matar();
  for (let tentativa = 1; ; tentativa++) {
    const ficaram = estado({ raiz: ws }).filter((s) => s.instalada).map((s) => s.rotulo ?? prefixo + s.nome);
    if (!ficaram.length) return;
    if (tentativa === 10) throw new Error(`não removi ${ficaram.join(", ")}`);
    await dormir(1_000); // launchd still lists for a few seconds what already left
  }
}

// null if the person typed `apagar`; otherwise the reason sentence and exit code: 2 without terminal, 130 on Ctrl-C, 1 otherwise.
async function semConfirmacao(ler, comando) {
  try {
    return (await ler("Para apagar, digite apagar: ")) === "apagar" ? null : { frase: "não digitou apagar: nada foi apagado", codigo: SAIDA.erro };
  } catch (e) {
    if (e.codigo === "SEM_TERMINAL") return { frase: `sem terminal: rode \`${comando}\` no seu terminal; nada foi apagado`, codigo: SAIDA_SEM_TERMINAL };
    if (e.codigo === "CANCELADO") return { frase: "cancelado: nada foi apagado", codigo: SAIDA_CANCELADO };
    throw e;
  }
}

// Removes the services and the OpenClaw profile and stops the database. With `apagarDados`, and only after the person confirms, also deletes
// the volume, the workspace and instalacao.json. The profile folder and volume only go if proven to be ours; without that
// they stay, the message says where, and the rest goes on. Stops at the first step that fails, says what already left and running again finishes.
// Returns a SAIDA code and never throws.
export async function desinstalar({ apagarDados = false } = {}, dep = {}) {
  const { motor = raizDoMotor(), casa = homedir(), plataforma = process.platform, ambiente = process.env, executar = spawnSync, ler = lerEscondido, dormir = dormirDeVerdade, log = console.log, erro = console.error } = dep;
  const {
    parar = pararServicos, remover = removerServicos, estado = estadoDosServicos, registros = registrosDosServicos, dentroDe = dentroDeServico, apagar = apagarPasta,
    tirarTrava = tirarTravaDoGit,
    donoDoBanco = (projeto) => donoDoBancoNoDocker(projeto, { executar }),
    banco: abrirDoWorkspace = (alvo) => bancoDoWorkspace(alvo, { motor, executar, ambiente }),
  } = dep;
  const instalacao = lerInstalacao({ motor });
  if (!instalacao) {
    erro(SEM_INSTALACAO);
    return SAIDA.erro;
  }
  const ws = instalacao.workspace;
  const arquivo = arquivoDaInstalacao(motor);
  const limpar = mascaraDe(ws);
  const base = "node ops/operations/install.mjs --desinstalar";
  const comando = apagarDados ? `${base} --apagar-dados` : base;
  // An earlier run already removed everything and stopped while deleting the workspace, maybe already without cliente.json and .env.
  const soFaltaApagar = instalacao.apagando === true;
  if (soFaltaApagar && !apagarDados) {
    erro(`falta só apagar ${ws}: rode ${base} --apagar-dados`);
    return SAIDA.erro;
  }

  const feitos = [];
  const fiz = (frase) => { feitos.push(frase); log(frase); };
  const apagarInteira = async (pasta) => {
    try { await apagar(pasta); } catch (e) { throw new Error(`não apaguei ${pasta} por inteiro (${e.message}); feche o que estiver usando a pasta`); }
  };
  let comecou = false;
  try {
    if (soFaltaApagar && foraDeAlcance(ws)) exigirWorkspace(ws);
    const cliente = soFaltaApagar ? null : clienteDaInstalacao(instalacao);
    const temNomes = temNomesGravados(instalacao);
    const volume = cliente && `${cliente.projetoBanco}_dados`;
    let banco = null;
    const perfil = cliente?.perfil ? pastaDoPerfil(casa, cliente.perfil) : null;
    // The personal WhatsApp session lives outside the workspace (stays connected on the phone until someone removes it): goes with the data.
    const whatsapp = cliente && apagarDados ? pastaDoWhatsapp(ws, { casa, env: {} }) : null;
    const temWhatsapp = Boolean(whatsapp) && existsSync(whatsapp);
    if (perfil) {
      recusarLink(perfil);
      exigirPastasSeparadas(perfil, { motor, ws });
    }
    if (cliente) {
      exigirNomesDaqui(ws, { motor, ws, casa, registros });
      banco = exigirBancoDaqui(ws, { motor, ws, donoDoBanco });
      exigirDeFora(ws, dentroDe);
    }
    // A run that stopped while deleting the profile may already have taken the config that proves whose it is.
    const doPerfil = perfil && donoDoPerfil(perfil, { motor });
    const apagaPerfil = Boolean(doPerfil) && temNomes && (doPerfil.dono === "daqui" || (instalacao.apagandoPerfil === true && doPerfil.config === "falta"));
    const bancoDaqui = () => !banco || situacaoDoBanco(banco, { motor, ws }) === "daqui";
    const apagaVolume = () => !banco || (temNomes && bancoDaqui());
    if (apagarDados) {
      exigirApagavel(ws, { motor, casa });
      if (instalacao.jaTinhaConteudo !== false) {
        const motivo = instalacao.jaTinhaConteudo ? "a pasta já tinha outras coisas antes da instalação" : "não está anotado se a pasta tinha outras coisas antes da instalação";
        const banco = cliente ? `; o banco sai com ${apagarBancoNaMao(cliente.projetoBanco)}` : "";
        throw new Error(`não apago ${ws}: ${motivo}. Nada foi apagado. Rode ${base}, sem o --apagar-dados, e depois apague à mão o que for do brain${banco}`);
      }
      for (const some of [ws, volume && apagaVolume() && `volume ${volume}`, arquivo, apagaPerfil && perfil, temWhatsapp && whatsapp]) if (some) log(`vai sumir: ${some}`);
      if (volume && banco?.semResposta) log(`volume ${volume}: o Docker não respondeu; só apago se der para saber que é desta instalação`);
      else if (volume && !apagaVolume()) log(`vai ficar: volume ${volume}`);
      if (doPerfil && !apagaPerfil) log(`vai ficar: ${perfil}`);
      if (lerVariaveis(ws).BACKUP_CHAVE) log("vai sumir: a BACKUP_CHAVE do .env. Os backups ficam, mas sem ela não abrem: guarde a chave antes");
      const recusa = await semConfirmacao(ler, comando);
      if (recusa) {
        erro(recusa.frase);
        return recusa.codigo;
      }
    }

    comecou = true;
    if (!soFaltaApagar) {
      await tirarServicos(ws, { motor, casa, plataforma, ambiente, prefixo: cliente.prefixoUnits, parar, remover, estado, dormir });
      fiz("serviços: removidos");
      if (!apagarDados) destravarGit(ws, { tirarTrava, log });

      if (!perfil) log("sem perfil no cliente.json: não apaguei nada do OpenClaw");
      else if (!doPerfil) log(`OpenClaw: ${perfil} já não existia`);
      else if (!apagaPerfil) log(`OpenClaw: ${perfil} ficou, porque não dá para provar que é desta instalação; se for, apague à mão`);
      else {
        anotarInstalacao(motor, { apagandoPerfil: true });
        await apagarInteira(perfil);
        anotarInstalacao(motor, { apagandoPerfil: undefined });
        fiz(`OpenClaw: apaguei ${perfil}`);
      }

      if (banco?.semResposta) banco = exigirBancoDaqui(ws, { motor, ws, donoDoBanco }); // the services took a while to leave
      if (banco?.semResposta) throw new Error(`${apagarDados ? `o volume ${volume} não foi apagado` : "o banco não foi parado"}: ${banco.semResposta}; ${ABRA_O_DOCKER}`);
      if (apagarDados ? apagaVolume() : bancoDaqui()) {
        abrirDoWorkspace(ws).parar({ apagarVolume: apagarDados });
        fiz(apagarDados ? `banco: apaguei o volume ${volume}` : "banco: parado");
      } else {
        const naMao = apagarDados ? `apague com ${apagarBancoNaMao(cliente.projetoBanco)}` : `pare com docker stop ${containerDoBanco(cliente)}`;
        log(`banco: não mexi no ${cliente.projetoBanco}, porque não dá para provar que é desta instalação; se for, ${naMao}`);
      }
    }
    if (!apagarDados) {
      anotarInstalacao(motor, { desinstalado: true });
      log(`ficaram: ${ws}, volume ${volume} e ${arquivo}; para apagar também: ${base} --apagar-dados`);
      return SAIDA.ok;
    }

    if (temWhatsapp) {
      await apagarInteira(whatsapp);
      fiz(`WhatsApp pessoal: apaguei ${whatsapp}`);
    }
    anotarInstalacao(motor, { apagando: true });
    await apagarInteira(ws);
    fiz(`workspace: apaguei ${ws}`);
    rmSync(arquivo, { force: true });
    log("pronto: desinstalado");
    return SAIDA.ok;
  } catch (e) {
    if (!comecou) {
      erro(limpar(e.message));
      return SAIDA.erro;
    }
    erro(`não terminei: ${limpar(e.message)}`);
    if (feitos.length) erro(`já feito: ${feitos.join("; ")}`);
    else if (!soFaltaApagar) erro("nenhum dado foi apagado");
    erro(`resolva isso e rode ${comando} de novo: ele continua de onde parou`);
    return SAIDA.erro;
  }
}
