// The account created on the "Create account" screen (estado/conexoes/conta.json, outside git): the email or username the owner chose. Valid in the
// sign-in field instead of their profile id, which is born at install ("dono") before anyone says the name. On the person's
// computer they may leave it for later, and then the file only says that.
import { arquivoConexao } from "../common/paths.mjs";
import { erro, gravarAtomico, lerJson } from "../common/util.mjs";
import { definirSenha, lerSenhas, MIN_SENHA } from "./password.mjs";
import { desligarGoogle, lerGoogle, ligarGoogle, usuarioDoEmail } from "./google.mjs";

/** Nobody created a password or connected Google: the installation is nobody's yet. An unreadable file throws, and does not count as "without". */
export const semConta = (raiz) => !Object.keys(lerSenhas(raiz)).length && !Object.keys(lerGoogle(raiz).contas).length;

const limpar = (texto) => String(texto ?? "").trim().toLowerCase().slice(0, 254);
const lerConta = (raiz) => lerJson(arquivoConexao(raiz, "conta")) ?? {};
const gravarConta = (raiz, conta) => gravarAtomico(arquivoConexao(raiz, "conta"), JSON.stringify(conta) + "\n", 0o600);
const NOME = /^[^\s<>"'&]{2,}$/;

/** The profile of whoever typed this in the sign-in field: the account name, the connected Google email or the id itself. */
export function perfilDoUsuario(raiz, texto) {
  const digitado = limpar(texto), conta = lerConta(raiz);
  return digitado && conta.usuario === digitado && typeof conta.pessoa === "string" ? conta.pessoa : usuarioDoEmail(raiz, digitado);
}

/** The email of the Google account connected to this person, or null. */
export function emailDoGoogle(raiz, pessoa) { try { return lerGoogle(raiz).contas[pessoa]?.email ?? null; } catch { return null; } }
const nomeDaConta = (raiz, pessoa) => { const conta = lerConta(raiz); return conta.pessoa === pessoa && typeof conta.usuario === "string" ? conta.usuario : null; };

/** What the person types to sign in: the name chosen on the account, the connected Google email or, without them, the id. */
export const usuarioDaPessoa = (raiz, pessoa) => nomeDaConta(raiz, pessoa) ?? (emailDoGoogle(raiz, pessoa) || pessoa);

const conferirTamanho = (senha) => { if (typeof senha !== "string" || [...senha].length < MIN_SENHA) throw erro(400, `A senha precisa de pelo menos ${MIN_SENHA} caracteres.`); };

/** The password of an installation that does not have one yet. */
export function criarSenha(raiz, pessoa, senha) {
  conferirTamanho(senha);
  definirSenha(raiz, pessoa, senha);
}

export function criarConta(raiz, pessoa, { usuario, senha }) {
  const nome = limpar(usuario);
  if (!NOME.test(nome)) throw erro(400, "Use um email ou um usuário sem espaços.");
  conferirTamanho(senha);
  gravarConta(raiz, { pessoa, usuario: nome });
  definirSenha(raiz, pessoa, senha); // last: with the password on disk the account exists and the installation code dies
}

/** The first account, with Google instead of the password. Nothing waits in between: of two concurrent rounds, the second already finds the account. */
export function criarContaComGoogle(raiz, pessoa, { sub, email }) {
  if (!semConta(raiz)) throw erro(409, "Esta instalação já tem conta. Entre com ela.");
  ligarGoogle(raiz, pessoa, { sub, email });
}

/** Removes Google. The email the person typed still counts in the sign-in field, now with the password. */
export function tirarGoogle(raiz, pessoa) {
  const usuario = usuarioDaPessoa(raiz, pessoa);
  desligarGoogle(raiz, pessoa);
  const conta = lerConta(raiz);
  if (usuario !== pessoa && NOME.test(usuario) && (conta.pessoa ?? pessoa) === pessoa) gravarConta(raiz, { pessoa, usuario });
}

/** "Not now", on first open on the person's computer: applies to the installation, and the question does not come back on its own. */
export const deixarParaDepois = (raiz) => gravarConta(raiz, { ...lerConta(raiz), depois: new Date().toISOString() });
export const ficouParaDepois = (raiz) => typeof lerConta(raiz).depois === "string";
