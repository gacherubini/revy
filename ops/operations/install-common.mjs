// What the local installation and its maintenance (update, uninstall) use together: exit codes, environment of the
// child processes and the workspace Postgres.
import { spawnSync } from "node:child_process";
import { ambienteLocal } from "../common/local-environment.mjs";
import { comandoDeParar, comandoDeSubir } from "../common/database-compose.mjs";
import { containerDoBanco, lerCliente } from "../common/client.mjs";
import { ambienteComRaizes, raizDoMotor } from "../common/roots.mjs";

export const SAIDA = Object.freeze({ ok: 0, erro: 1, uso: 2, faltaRequisito: 10, faltaSenha: 11, configInvalida: 12, semSaude: 13, faltaIdentidade: 14 });
export const MAX_SAIDA = 16 * 1024 * 1024; // docker pulling the image exceeds the default 1 MB, and spawnSync would kill the process
const TETO_BANCO_MS = 60_000;
const TETO_PARAR_BANCO_MS = 120_000;

export const SEM_INSTALACAO = "nada instalado neste motor: rode node ops/operations/install.mjs";
export const ABRA_O_DOCKER = "confira se o Docker está aberto";

// The end of a process stderr, or whatever there is in its place.
export const ultimaLinha = (r) => String(r.stderr ?? "").split(/\r?\n/).filter((l) => l.trim()).pop() ?? r.error?.code ?? "sem detalhe";

export const dormirDeVerdade = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Repeats `conferir` until it works or the deadline ends. Checks at least once and returns the last answer.
export async function ateDarCerto(conferir, { limiteMs, passoMs, dormir }) {
  const fim = Date.now() + limiteMs;
  for (;;) {
    const deu = await conferir();
    if (deu || Date.now() >= fim) return deu;
    await dormir(passoMs);
  }
}

// Environment of the installer's children: that of the local installation, without the profile and config the shell may point to.
export function ambienteDaInstalacao(workspace, { motor, ambiente }) {
  const env = ambienteLocal(workspace, { ambiente });
  for (const nome of ["BRAIN_PERFIL", "BRAIN_RAIZ", "BRAIN_CONFIG", "BRAIN_CONFIG_GERAR"]) delete env[nome];
  return ambienteComRaizes(workspace, { env, motor });
}

// database.mjs imports pg: only comes in when talking to the database, because the installation commands have to open without
// node_modules (an npm ci cut midway leaves it empty).
const comPg = () => import("../common/database.mjs");

// This workspace's Postgres, with the URL only from its .env. `subir` returns when the database answers; `parar` keeps the data,
// unless with `apagarVolume`.
export function bancoDoWorkspace(workspace, { motor = raizDoMotor(), executar = spawnSync, abrirBanco, dormir = dormirDeVerdade, limiteMs = TETO_BANCO_MS, ambiente = process.env } = {}) {
  const comBanco = async (fazer) => {
    const pg = await comPg();
    const banco = (abrirBanco ?? pg.abrir)(pg.urlDoBanco({ raiz: workspace, env: {} }));
    try { return await fazer(banco, pg); } finally { await banco.fechar().catch(() => {}); }
  };
  const responde = () => comBanco((banco, { saude }) => saude(banco));
  // Runs this workspace's compose; if it fails, throws `falhou` with the end of what docker said.
  const compose = ({ args, env }, falhou, { timeout } = {}) => {
    const r = executar("docker", args, { cwd: workspace, env: { ...ambienteDaInstalacao(workspace, { motor, ambiente }), ...env }, encoding: "utf8", timeout, maxBuffer: MAX_SAIDA, windowsHide: true });
    if (r.status !== 0) throw new Error(`${falhou}: ${ultimaLinha(r)}`);
  };
  return {
    saude: responde,
    migrar: () => comBanco((banco, { migrar }) => migrar(banco)),
    async subir() {
      const cliente = lerCliente(workspace);
      compose(comandoDeSubir({ workspace, projeto: cliente.projetoBanco, fixarProjeto: true }), "o docker não subiu o banco");
      if (!(await ateDarCerto(responde, { limiteMs, passoMs: 2_000, dormir }))) {
        throw new Error(`o banco não respondeu em ${TETO_BANCO_MS / 1000} s: veja docker logs ${containerDoBanco(cliente)}`);
      }
    },
    parar({ apagarVolume = false } = {}) {
      const projeto = lerCliente(workspace).projetoBanco;
      const falhou = apagarVolume ? `o volume ${projeto}_dados não foi apagado` : "o banco não foi parado";
      try { compose(comandoDeParar({ workspace, projeto, apagarVolume }), falhou, { timeout: TETO_PARAR_BANCO_MS }); } catch (e) { throw new Error(`${e.message}; ${ABRA_O_DOCKER}`); }
    },
  };
}
