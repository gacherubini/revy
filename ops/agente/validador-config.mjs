// Gateway config validator that stays open: the dashboard starts it with `gateway.sh --validador` (the same environment as
// `gateway.sh config validate`) and asks for one validation per line. It does what `openclaw config validate` does
// (readConfigFileSnapshotWithPluginMetadata strict + finishConfigValidationForCli), without starting the CLI every time: on the VPS the
// CLI takes about 8 s, almost all loading OpenClaw and the plugins; here that happens once (measured on 21 Dec 2026).
// It neither generates nor writes the config: it reads the one in use.
//
//   node validador-config.mjs <openclaw binary> <workspace .env file>
//
// Input: one JSON line per request ({"id":1}). Output: one "@@validador {json}" line per reply (the rest of stdout is
// OpenClaw's and is ignored): { id, ok: true, caminho, config, env, arquivoEnv } | { id, ok: false, erro } | { id, velho: true }.
// `config` and `env` are the sha256 of the validated text and of the .env this process started with. "velho" (the .env or OpenClaw
// changed since startup): the process exits, and the asker validates through the CLI.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { pathToFileURL } from "node:url";

export const MARCA = "@@validador ";
const hash = (texto) => createHash("sha256").update(texto).digest("hex");
const lerOuNada = (arquivo) => { try { return readFileSync(arquivo, "utf8"); } catch { return ""; } };

// Folder of the openclaw package from the binary: npm/nvm link (Linux), node_modules .bin/openclaw or Windows'
// global npm (script beside node_modules/).
export function pacoteDoOpenclaw(binario) {
  const ehPacote = (dir) => { try { return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")).name === "openclaw"; } catch { return false; } };
  const candidatos = [];
  try { for (let d = dirname(realpathSync(binario)); ; d = dirname(d)) { candidatos.push(d); if (dirname(d) === d) break; } } catch { /* no link */ }
  const dir = dirname(binario);
  candidatos.push(join(dir, "..", "openclaw"), join(dir, "node_modules", "openclaw"), join(dir, "..", "lib", "node_modules", "openclaw"));
  const achado = candidatos.find(ehPacote);
  if (!achado) throw new Error(`não achei o pacote do openclaw a partir de ${binario}`);
  return achado;
}

// The function `nome` exported by one of the dist's `<prefix>*.mjs` chunks (names carry a hash and change every version).
async function exportada(dist, prefixo, nome) {
  for (const arquivo of readdirSync(dist).filter((f) => f.startsWith(prefixo) && f.endsWith(".mjs")).sort()) {
    const m = await import(pathToFileURL(join(dist, arquivo)).href);
    if (typeof m[nome] === "function") return m[nome];
  }
  throw new Error(`não achei ${nome} no OpenClaw (${prefixo}*.mjs)`);
}

// Loads OpenClaw and returns the function that validates the config in use, like `config validate`.
export async function carregar({ binario, arquivoEnv }) {
  const pacote = pacoteDoOpenclaw(binario), dist = join(pacote, "dist");
  if (!existsSync(join(dist, "config", "config.js"))) throw new Error(`o OpenClaw em ${pacote} não tem dist/config/config.js`);
  // Like the CLI: the .env of the current folder and of the state, without overriding the environment (the profile already came from gateway.sh).
  (await exportada(dist, "dotenv-", "loadCliDotEnv"))({ quiet: true });
  const { readConfigFileSnapshotWithPluginMetadata } = await import(pathToFileURL(join(dist, "config", "config.js")).href);
  const terminar = await exportada(dist, "config-cli-validation-", "finishConfigValidationForCli");
  const envDaSubida = hash(lerOuNada(arquivoEnv)), versao = lerOuNada(join(pacote, "package.json"));
  return async function validar() {
    if (hash(lerOuNada(arquivoEnv)) !== envDaSubida || lerOuNada(join(pacote, "package.json")) !== versao) return { velho: true };
    const s = await terminar(await readConfigFileSnapshotWithPluginMetadata({ observe: false, prepareValidation: "strict" }));
    if (!s.exists) return { ok: false, erro: `Config file not found: ${s.path}` };
    if (!s.valid) {
      const linhas = (s.issues ?? []).map((i) => `${i.path ?? ""}: ${i.message ?? ""}`.trim());
      return { ok: false, erro: `OpenClaw config is invalid: ${s.path}${linhas.length ? "\n" + linhas.join("\n") : ""}` };
    }
    return { ok: true, caminho: s.path, config: hash(s.raw ?? ""), env: envDaSubida, arquivoEnv };
  };
}

async function principal() {
  const [binario, arquivoEnv] = process.argv.slice(2);
  // stdout belongs to the protocol: whatever OpenClaw writes to the console goes to stderr.
  console.log = console.info = console.error;
  // Exits only after the reply is out: on Windows writing to the pipe is asynchronous.
  const responder = (r) => new Promise((pronto) => process.stdout.write(MARCA + JSON.stringify(r) + "\n", pronto));
  let validar, falha = null;
  try { validar = await carregar({ binario, arquivoEnv }); } catch (e) { falha = e; }
  let fila = Promise.resolve();
  const linhas = createInterface({ input: process.stdin });
  linhas.on("line", (linha) => {
    let id = null;
    try { id = JSON.parse(linha).id ?? null; } catch { return; }
    fila = fila.then(async () => {
      if (falha) { await responder({ id, velho: true, erro: falha.message }); process.exit(1); }
      let r;
      try { r = await validar(); } catch (e) { r = { velho: true, erro: e?.message ?? String(e) }; }
      await responder({ id, ...r });
      if (r.velho) process.exit(0);
    });
  });
  linhas.on("close", () => fila.then(() => process.exit(0)));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) principal();
