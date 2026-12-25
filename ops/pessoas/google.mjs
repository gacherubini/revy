// The dashboard's "Continue with Google": the Google account connected to each person, in estado/conexoes/google-login.json (0600, outside git), next
// to the passwords. Until 24 Dec 2026 the file also kept the key the owner created in Google Cloud (`app`): it no longer serves
// anything and leaves on the next write. Accounts connected back then still count: the `sub` is the same for any client.
// Who gets in is the Google account connected by someone already inside the dashboard: the email alone opens nothing, the `sub` counts
// (the account number at Google, which does not change nor pass to another person).
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { arquivoConexao, relConexao } from "../comum/caminhos.mjs";
import { ehObjeto, erro, gravarAtomico } from "../comum/util.mjs";
import { lerPessoas } from "./pessoa.mjs";

export const ARQUIVO_GOOGLE = relConexao("google-login");
const SUB = /^[0-9]{5,64}$/;

// { contas: { person: { sub, email } } }. A broken file throws: the caller decides.
export function lerGoogle(raiz) {
  const arquivo = arquivoConexao(raiz, "google-login");
  if (!existsSync(arquivo)) return { contas: {} };
  let d;
  try { d = JSON.parse(readFileSync(arquivo, "utf8")); } catch { d = null; }
  if (!ehObjeto(d) || !ehObjeto(d.contas ?? {})) throw new Error(`${ARQUIVO_GOOGLE} corrompido`);
  return { contas: d.contas ?? {} };
}

function gravar(raiz, dados) {
  const arquivo = arquivoConexao(raiz, "google-login");
  mkdirSync(dirname(arquivo), { recursive: true });
  gravarAtomico(arquivo, JSON.stringify(dados, null, 2) + "\n", 0o600);
  try { chmodSync(arquivo, 0o600); } catch { /* Windows */ }
}

// A Google account opens a single person's profile.
export function ligarGoogle(raiz, pessoa, { sub, email }) {
  if (lerPessoas(raiz)[pessoa]?.dono !== true) throw erro(403, "Só o dono entra no painel.");
  if (!SUB.test(sub)) throw erro(400, "O Google não disse qual é a conta.");
  const d = lerGoogle(raiz);
  if (Object.entries(d.contas).some(([p, c]) => p !== pessoa && c?.sub === sub)) throw erro(409, "Essa conta do Google já abre o perfil de outra pessoa.");
  gravar(raiz, { contas: { ...d.contas, [pessoa]: { sub, email: String(email ?? "").slice(0, 254).toLowerCase() } } });
}

export function desligarGoogle(raiz, pessoa) {
  const { contas } = lerGoogle(raiz);
  delete contas[pessoa];
  gravar(raiz, { contas });
}

// The person this Google account opens, or null. As with the password, whoever stopped being owner does not get in.
export function quemEntraComGoogle(raiz, sub) {
  if (!SUB.test(sub)) return null;
  const pessoa = Object.entries(lerGoogle(raiz).contas).find(([, c]) => c?.sub === sub)?.[0];
  return pessoa && lerPessoas(raiz)[pessoa]?.dono === true ? pessoa : null;
}

// In the sign-in field the connected Google account email counts instead of the username. If not found, returns what came.
export function usuarioDoEmail(raiz, texto) {
  if (!texto.includes("@")) return texto;
  try { return Object.entries(lerGoogle(raiz).contas).find(([, c]) => c?.email === texto)?.[0] ?? texto; } catch { return texto; }
}
