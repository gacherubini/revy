// Whose names a local installation's are: the ~/.openclaw-<profile> folder, the services and the database. Workspaces come from the
// same template, with the same names, and two installations on the same computer would use the same folder, the same services and the
// same volume: one would take down the other, and uninstalling one would delete the other's data. Here things are only read, and it is only
// ours what is proven: an owner that cannot be known is neither ours nor another's, and whoever deletes leaves it in place.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";
import { containerDoBanco, lerCliente } from "../common/client.mjs";
import { lerVariaveis } from "../common/env-file.mjs";
import { arquivoDaInstalacao, lerInstalacao } from "../common/roots.mjs";
import { lerJson } from "../common/util.mjs";
import { ABRA_O_DOCKER, ultimaLinha } from "./install-common.mjs";
import { COMO_TER_NOMES_PROPRIOS, NOMES_DA_INSTALACAO, nomesEscritos, temOutrasCoisas } from "./install-workspace.mjs";

const TETO_DOCKER_MS = 15_000;
const DESINSTALE_POR_LA = "Desinstale por lá";
export const USE_OUTROS_NOMES = `Use nomes próprios neste workspace: ${COMO_TER_NOMES_PROPRIOS}`;
const DESINSTALAR = "node ops/operations/install.mjs --desinstalar";

// The path without Windows links, junctions or short names. For what does not exist yet, the parent folder that does exist counts.
export function caminhoReal(p) {
  const inteiro = resolve(p);
  try { return realpathSync.native(inteiro); } catch { return dirname(inteiro) === inteiro ? inteiro : join(caminhoReal(dirname(inteiro)), basename(inteiro)); }
}
const dobrarCaixa = (p) => (process.platform === "linux" ? p : p.toLowerCase());

// `filho` is `pai` or inside it, by the real path.
export function contem(pai, filho) {
  const rel = relative(dobrarCaixa(caminhoReal(pai)), dobrarCaixa(caminhoReal(filho)));
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}
export const mesmaPasta = (a, b) => dobrarCaixa(caminhoReal(a)) === dobrarCaixa(caminhoReal(b));

// ~/.openclaw-<profile>. Never another folder, whatever the profile text.
export function pastaDoPerfil(casa, perfil) {
  const nome = `.openclaw-${perfil}`;
  const pasta = join(resolve(casa), nome);
  if (dirname(pasta) !== resolve(casa) || basename(pasta) !== nome) throw new Error(`perfil inválido: ${perfil}`);
  return pasta;
}

// Throws if the profile folder is inside the workspace or engine, or one of them inside it: deleting one would take the other.
export function exigirPastasSeparadas(pasta, { motor, ws, instalando = false }) {
  for (const [oQue, outra, saida] of [["o workspace", ws, "Use outra pasta de workspace (--workspace <pasta>)"], ["o motor", motor, "Ponha o motor em outra pasta"]]) {
    if (!contem(pasta, outra) && !contem(outra, pasta)) continue;
    throw new Error(`${oQue} (${outra}) e a pasta do OpenClaw (${pasta}) estão um dentro do outro: desinstalar apagaria os dois. Não mexi em nada. ${instalando ? saida : "Apague à mão o que for do brain"}`);
  }
}

// Where macOS and Linux mount external and network disks.
const MONTAGEM = /^(\/Volumes\/[^/]+|\/mnt\/[^/]+|\/media\/[^/]+\/[^/]+|\/run\/media\/[^/]+\/[^/]+)/;

// Disk off or network down, or a folder the system does not let one look at: cannot say whether the folder exists.
export function foraDeAlcance(pasta) {
  try {
    statSync(pasta);
    return false;
  } catch (e) {
    if (e.code !== "ENOENT" && e.code !== "ENOTDIR") return true;
    return !existsSync(resolve(pasta).match(MONTAGEM)?.[1] ?? parse(resolve(pasta)).root);
  }
}

// Whose is the path a config, service or container points to: "daqui", "outra", "sumiu" (the engine or workspace
// moved or was deleted), "fora" (out of reach) or null without a path.
function deQuem(pasta, daqui) {
  if (!pasta) return null;
  if (mesmaPasta(pasta, daqui)) return "daqui";
  if (existsSync(pasta)) return "outra";
  return foraDeAlcance(pasta) ? "fora" : "sumiu";
}

// Throws if the cliente.json in `nomesDe` does not have the names noted at installation: with another name, what was installed would be
// left behind and what belongs to another brain would be hit. An installation without noted names passes, and nothing of it is proven by them.
export function exigirNomesGravados(instalacao, nomesDe, { ws, campos = NOMES_DA_INSTALACAO, depois = "rode de novo" }) {
  if (!temNomesGravados(instalacao)) return;
  const agora = nomesEscritos(nomesDe);
  // The record from before "local" was noted only has the four names: its "local" is not compared.
  const mudaram = campos.filter((campo) => instalacao[campo] !== agora[campo] && !(campo === "local" && instalacao.local === undefined));
  if (!mudaram.length) return;
  const diferencas = mudaram.map((campo) => `${campo} era ${JSON.stringify(instalacao[campo]) ?? "vazio"} e agora ${agora[campo] === undefined ? "falta ou não vale" : `é ${JSON.stringify(agora[campo])}`}`);
  const conserto = mudaram.map((campo) => (instalacao[campo] === undefined ? `tire "${campo}"` : `ponha "${campo}": ${JSON.stringify(instalacao[campo])}`));
  throw new Error(`os nomes em ${join(ws, "config", "cliente.json")} não são os desta instalação: ${diferencas.join("; ")}. Não mexi em nada. Nesse arquivo, ${conserto.join(", ")} e ${depois}`);
}

export const temNomesGravados = (instalacao) => NOMES_DA_INSTALACAO.some((campo) => instalacao?.[campo] !== undefined);

// What to do when the names belong to another installation. Its `--apagar-dados` deletes the workspace noted there: only goes into the
// advice if that workspace is known and is not the `ws` here.
function comoInstalar({ motor, workspace }, ws) {
  const deLa = motor ? lerInstalacao({ motor })?.workspace : undefined;
  if ([workspace, deLa].some((p) => p && mesmaPasta(p, ws))) return `Esse motor usa este mesmo workspace: rode lá ${DESINSTALAR}, que deixa os dados no lugar`;
  if (!deLa || !existsSync(deLa) || (workspace && !mesmaPasta(workspace, deLa))) return USE_OUTROS_NOMES;
  return `${USE_OUTROS_NOMES}. Ou, se não precisa mais daquele brain, rode ${DESINSTALAR} --apagar-dados na pasta do motor dele: isso apaga os dados dele, o workspace ${deLa} e o banco`;
}

// `ws` is the workspace being installed, or null in the other commands.
function recusar(oQue, { motor, workspace }, ws) {
  const doDono = workspace ?? lerInstalacao({ motor })?.workspace;
  const quem = [doDono && `workspace ${doDono}`, motor && `motor ${resolve(motor)}`].filter(Boolean).join(", ");
  throw new Error(`${oQue} é de outra instalação deste computador (${quem}). Não mexi em nada. ${ws ? comoInstalar({ motor, workspace }, ws) : DESINSTALE_POR_LA}`);
}

const recusarFora = (oQue, pasta) => {
  throw new Error(`${oQue} aponta para ${pasta}, num disco que não responde: não dá para saber de quem é. Não mexi em nada. Ligue o disco e rode de novo`);
};

// The profile folder and whose it is: null if it does not exist, otherwise { dono, motor, config }. `dono` is deQuem's, or
// "desconhecido" if the config does not point to a brain engine. gateway.sh writes in it the plugin path, which is in the
// engine of whoever uses the profile (at the address from before the English names until the gateway starts again).
export function donoDoPerfil(pasta, { motor }) {
  if (!existsSync(pasta)) return null;
  const FIM = /\/ops\/(?:agent|agente)\/plugin$/;
  const arquivo = join(pasta, "openclaw.json");
  const dado = lerJson(arquivo);
  const caminhos = dado?.plugins?.load?.paths;
  const doPerfil = (Array.isArray(caminhos) ? caminhos : []).find((p) => typeof p === "string" && FIM.test(p))?.replace(FIM, "") ?? null;
  return { dono: deQuem(doPerfil, motor) ?? "desconhecido", motor: doPerfil, config: dado ? "lida" : existsSync(arquivo) ? "ilegível" : "falta" };
}

// The temporary file gateway.sh creates with `mktemp openclaw.json.brain-XXXXXX` next to the config; killed midway on Windows,
// it stays. The brain- prefix tells it apart from a person's copy, like openclaw.json.backup.
const TEMPORARIO_DA_CONFIG = /^openclaw\.json\.brain-[A-Za-z0-9]{6}$/;
export const ehTemporarioDaConfig = (nome) => TEMPORARIO_DA_CONFIG.test(nome);

// Installing writes the config in the profile folder: one that already has one only works if it is ours, or of an engine that no longer exists.
// A broken config of a profile this installation already noted too: the gateway remakes it. Without config, an empty folder, one with
// only gateway.sh temporaries, or one a --desinstalar of this installation stopped deleting (`apagando`); with other
// files it may belong to an OpenClaw that keeps the config elsewhere.
function exigirPerfilLivre(pasta, achado, { anotado, apagando }) {
  const OUTRO = `pode ser de outro OpenClaw seu. Não mexi em nada. Use outro "perfil" no config/cliente.json deste workspace ou, se essa pasta não serve mais, mude o nome dela`;
  if (achado.config === "falta") {
    if (apagando || readdirSync(pasta).every(ehTemporarioDaConfig)) return;
    throw new Error(`${pasta} já existe, sem openclaw.json mas com outros arquivos: ${OUTRO}`);
  }
  if (["daqui", "sumiu"].includes(achado.dono) || (anotado && achado.config === "ilegível")) return;
  if (achado.dono === "fora") recusarFora(pasta, achado.motor);
  throw new Error(`${pasta} já existe e não é desta instalação: ${OUTRO}`);
}

// Throws if the profile folder or a service with the names of `nomesDe` (the folder with config/cliente.json) belongs to another
// installation. `registros` is service.mjs's. `instalando` changes the advice at the end of the sentence and does not accept a profile without owner.
// A service with a broken file only passes if the noted names say it is ours. Returns the registered services.
export function exigirNomesDaqui(nomesDe, { motor, ws, casa, registros, instalando = false }) {
  const instalaEm = instalando ? ws : null;
  const instalacao = lerInstalacao({ motor });
  const { perfil } = lerCliente(nomesDe);
  const pasta = perfil && pastaDoPerfil(casa, perfil);
  const achado = pasta && donoDoPerfil(pasta, { motor });
  if (pasta && instalando) exigirPastasSeparadas(pasta, { motor, ws, instalando });
  if (achado?.dono === "outra") recusar(pasta, { motor: achado.motor }, instalaEm);
  const anotado = instalacao?.perfil === perfil;
  if (achado && instalando) exigirPerfilLivre(pasta, achado, { anotado, apagando: anotado && instalacao.apagandoPerfil === true });
  const registrados = registros({ raiz: nomesDe, casa });
  for (const r of registrados) {
    if (r.arquivo && !temNomesGravados(instalacao)) {
      throw new Error(`o arquivo do serviço ${r.rotulo}, ${r.arquivo}, está estragado ou não deu para ler, e não dá para saber de quem é. Não mexi em nada. Se ele não serve mais, apague e rode de novo`);
    }
    if (r.alheio) throw new Error(`o serviço ${r.rotulo} já existe e não é de um brain. Não mexi em nada. ${instalando ? USE_OUTROS_NOMES : DESINSTALE_POR_LA}`);
    const donos = [[r.motor, deQuem(r.motor, motor)], [r.workspace, deQuem(r.workspace, ws)]];
    if (donos.some(([, dono]) => dono === "outra")) recusar(`o serviço ${r.rotulo}`, r, instalaEm);
    const fora = donos.find(([, dono]) => dono === "fora");
    if (fora) recusarFora(`o serviço ${r.rotulo}`, fora[0]);
  }
  return registrados;
}

// The database that already exists with this name: null if Docker says there is none, otherwise from which engine and workspace the container started.
// Both are null only with the volume, no container, and when Docker does not answer (`semResposta`, with what it said).
export function donoDoBancoNoDocker(projeto, { executar = spawnSync } = {}) {
  const docker = (args) => executar("docker", args, { encoding: "utf8", timeout: TETO_DOCKER_MS, windowsHide: true });
  const naoHa = (r) => r.status !== null && /no such (object|container|volume)/i.test(String(r.stderr ?? ""));
  const r = docker(["inspect", "--type", "container", "-f", "{{json .Config.Labels}}", containerDoBanco({ projetoBanco: projeto })]);
  if (r.status !== 0) {
    const volume = naoHa(r) ? docker(["volume", "inspect", `${projeto}_dados`]) : r;
    if (volume.status === 0) return { motor: null, workspace: null };
    return naoHa(volume) ? null : { motor: null, workspace: null, semResposta: ultimaLinha(volume) };
  }
  let rotulos = {};
  try { rotulos = JSON.parse(r.stdout) ?? {}; } catch { /* without a usable label: unknown owner */ }
  // Compose joins with commas the files it received, and the path may have a comma: the whole label is tried first.
  const arquivo = (nome) => {
    const rotulo = String(rotulos[`com.docker.compose.project.${nome}`] ?? "");
    return existsSync(rotulo) || existsSync(dirname(rotulo)) ? rotulo : rotulo.split(",")[0];
  };
  // A container created before the English names carries the old path until it is created again.
  const motor = arquivo("config_files").match(/^(.+)[\\/]ops[\\/](?:common[\\/]database|comum[\\/]banco)[\\/]compose\.yml$/)?.[1] ?? null;
  const env = arquivo("environment_file");
  return { motor, workspace: env ? dirname(env) : null };
}

// Whose is the database `donoDoBanco` found, as deQuem, or "desconhecido". It belongs to whoever has the password, which is in the
// workspace .env: with the same workspace, the engine may be another.
export function situacaoDoBanco(achado, { motor, ws }) {
  if (!achado) return null;
  const peloWs = deQuem(achado.workspace, ws);
  if (peloWs && peloWs !== "sumiu") return peloWs;
  const peloMotor = deQuem(achado.motor, motor);
  return peloMotor && peloMotor !== "sumiu" ? peloMotor : "desconhecido";
}

// Throws if the database with the name of `nomesDe` belongs to another installation or, when installing, if it cannot be known whose it is or this
// workspace does not have its password. Returns what `donoDoBanco` found.
export function exigirBancoDaqui(nomesDe, { motor, ws, donoDoBanco, instalando = false }) {
  const { projetoBanco } = lerCliente(nomesDe);
  const achado = donoDoBanco(projetoBanco);
  if (!achado) return null;
  const dono = situacaoDoBanco(achado, { motor, ws });
  if (dono === "outra") recusar(`o banco ${projetoBanco}`, achado, instalando ? ws : null);
  if (!instalando) return achado;
  if (achado.semResposta) throw new Error(`não deu para ver se já existe um banco ${projetoBanco}: ${achado.semResposta}. Não mexi em nada; ${ABRA_O_DOCKER}`);
  if (dono === "fora") recusarFora(`o banco ${projetoBanco}`, achado.workspace ?? achado.motor);
  const { BRAIN_DB_SENHA, BRAIN_DB_URL } = lerVariaveis(ws);
  if (!BRAIN_DB_SENHA && !BRAIN_DB_URL) {
    throw new Error(`já existe um banco ${projetoBanco}, de uma instalação anterior, e este workspace não tem a senha dele. Não mexi em nada. Se você tem a senha, ponha BRAIN_DB_SENHA no .env deste workspace e rode de novo; se não precisa mais desses dados, apague com ${apagarBancoNaMao(projetoBanco)}`);
  }
  return achado;
}

export const apagarBancoNaMao = (projeto) => `docker rm -f ${containerDoBanco({ projetoBanco: projeto })} e docker volume rm ${projeto}_dados`;

// Why this folder cannot become the workspace, or null. An empty folder counts (or with only config/cliente.json), the one that already is this
// installation's workspace and one a run stopped midway started (only accepts empty or with .env). Never the engine, the home folder or one containing one.
export function recusaDaPasta(motor, workspace, { casa }) {
  const ws = resolve(workspace);
  if (contem(ws, motor) || contem(ws, casa) || contem(motor, ws)) {
    return `${ws} é o motor, a sua pasta pessoal, ou uma pasta que contém um deles ou está dentro do motor. Não mexi em nada. Escolha uma pasta vazia com --workspace`;
  }
  const instalacao = lerInstalacao({ motor });
  const preparando = lerJson(arquivoDaInstalacao(motor))?.preparando;
  const eDesta = instalacao ? mesmaPasta(instalacao.workspace, ws) : preparando?.pasta !== undefined && mesmaPasta(preparando.pasta, ws);
  if (eDesta || !temOutrasCoisas(ws, { tolerar: [".env"] })) return null;
  return `${ws} já tem outras coisas e não é o workspace desta instalação; não vou misturar o brain com elas (o git-sync commitaria e empurraria tudo). Não mexi em nada. Escolha uma pasta vazia com --workspace`;
}
