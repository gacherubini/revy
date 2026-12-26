// `revy entrar`: the person proves they own the installation through the computer terminal, not by being on the same machine.
//
//   docker compose exec -u root revy revy entrar             an address that opens the dashboard, once, for 60 s
//   docker compose exec -u root revy revy entrar --codigo    another code to create the account on a server, for 24 h
//
// The container's root is the proof: only whoever commands Docker gets in with it. Agents run as `revy`, with no way to become root
// (cap_drop ALL and no-new-privileges), and a fake terminal they can make with `script`. The hash is in a root folder, which
// the dashboard only reads. That is why the image copies this file outside /app, which belongs to `revy`, and it imports nothing from there.
import { createHash, randomBytes, randomInt } from "node:crypto";
import { readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const PASTA_DO_ROOT = "/var/lib/revy";
export const COMANDO = "docker compose exec -u root revy revy entrar";
export const BILHETE_MS = 60_000, CODIGO_MS = 24 * 3_600_000;
export const hashDaProva = (texto) => createHash("sha256").update(texto).digest("hex");
export const novoBilhete = () => randomBytes(32).toString("base64url");

// 12 letters and numbers (60 bits), without the confusable ones: whoever types O, I or L gets it right anyway.
const LETRAS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const novoCodigo = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETRAS[randomInt(LETRAS.length)]).join("")).join("-");
export const normalizarCodigo = (texto) => String(texto ?? "").toUpperCase().replace(/[^0-9A-Z]/g, "").replaceAll("O", "0").replace(/[IL]/g, "1");

// The internet address as the dashboard knows it: some paste it with https:// and a trailing slash.
export const limparDominio = (texto) => String(texto ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "");
export const enderecoDoBilhete = (origem, bilhete) => `${origem}/entrar/bilhete#${bilhete}`;
export const enderecoDoCodigo = (origem, codigo) => `${origem}/entrar/criar#${codigo}`;

const EN = {
  root: `This opens the dashboard as the owner, so it only works from outside the container:\n  ${COMANDO}`,
  terminal: "Run this in your own terminal: the address opens the dashboard.",
  parado: "The dashboard isn't answering yet. Wait a moment and try again.",
  bilhete: "Open this address within 60 seconds. It works once:",
  temConta: "This installation already has an account: sign in with it, or run this without --codigo.",
  semDominio: "There is no address on the internet here (REVY_DOMINIO), so no account is needed. Run this without --codigo.",
  codigo: "To create the account, open this address (good for 24 hours):",
  digitar: "Or type the code on that page:",
};
const PT = {
  root: `Isto abre o painel como dono, então só funciona de fora do container:\n  ${COMANDO}`,
  terminal: "Rode no seu próprio terminal: o endereço abre o painel.",
  parado: "O painel ainda não está respondendo. Espere um pouco e tente de novo.",
  bilhete: "Abra este endereço em até 60 segundos. Ele vale uma vez:",
  temConta: "Esta instalação já tem conta: entre com ela, ou rode sem o --codigo.",
  semDominio: "Aqui não há endereço na internet (REVY_DOMINIO), então não precisa de conta. Rode sem o --codigo.",
  codigo: "Para criar a conta, abra este endereço (vale 24 horas):",
  digitar: "Ou digite o código nessa página:",
};

function gravar(pasta, nome, texto) {
  const arquivo = join(pasta, nome);
  writeFileSync(`${arquivo}.novo`, `${hashDaProva(texto)}\n`, { mode: 0o644 });
  renameSync(`${arquivo}.novo`, arquivo);
}

// `podeCriar()`: the dashboard still accepts creating an account (true), already has one (false) or did not answer (null).
export async function entrar(args, { env = process.env, uid = process.getuid?.(), tty = process.stdout.isTTY, pasta = PASTA_DO_ROOT, idioma = "en", podeCriar, log = console.log }) {
  const t = idioma === "pt" ? PT : EN, dominio = limparDominio(env.REVY_DOMINIO), falhar = (texto) => { throw new Error(texto); };
  if (uid !== 0) falhar(t.root);
  const comCodigo = args.includes("--codigo");
  // The address cannot end up in a cron or CI log. The code the server installer keeps to show.
  if (!comCodigo && !tty) falhar(t.terminal);
  const semConta = await podeCriar();
  if (semConta === null) falhar(t.parado);
  if (comCodigo) {
    if (!semConta) falhar(t.temConta);
    if (!dominio) falhar(t.semDominio);
    const codigo = novoCodigo();
    gravar(pasta, "codigo", normalizarCodigo(codigo));
    return log(`${t.codigo}\n  ${enderecoDoCodigo(`https://${dominio}`, codigo)}\n${t.digitar} ${codigo}`);
  }
  const bilhete = novoBilhete();
  gravar(pasta, "bilhete", bilhete);
  // Without an account, the internet address does not open with a ticket: only the create account screen shows there.
  const origens = [`http://localhost:${env.REVY_PORTA || 8787}`, ...(dominio && !semConta ? [`https://${dominio}`] : [])];
  log(`${t.bilhete}\n${origens.map((o) => `  ${enderecoDoBilhete(o, bilhete)}`).join("\n")}`);
}

async function podeCriarNoPainel() {
  try {
    const { status } = await fetch("http://127.0.0.1:8787/entrar/criar", { redirect: "manual", signal: AbortSignal.timeout(5_000) });
    return status === 200 ? true : status === 404 ? false : null;
  } catch { return null; }
}
// The workspace one, if root reaches it; otherwise the installation request.
function idiomaDaqui(env) {
  try { return JSON.parse(readFileSync("/home/revy/brain/config/cliente.json", "utf8")).idioma; } catch { return env.REVY_IDIOMA; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  entrar(process.argv.slice(2), { idioma: idiomaDaqui(process.env), podeCriar: podeCriarNoPainel }).catch((e) => { console.error(e.message); process.exit(2); });
}
