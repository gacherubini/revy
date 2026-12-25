// The card level: how much checking it goes through. Grill chooses, the owner changes it on screen and the server only raises it, when the card
// touches a sensitive file. Pure functions; criarEsteira (pipeline.mjs) writes.
import { prefixosNovos } from "./old-folders.mjs";

export const NIVEIS = Object.freeze(["rapida", "normal", "cuidadosa"]);

// An old card, or one with Grill still open, has no level: `normal` applies.
export const nivelDo = (card) => (NIVEIS.includes(card?.nivel) ? card.nivel : "normal");
// Without Product or Design.
export const enxuto = (card) => nivelDo(card) === "rapida" || card?.tamanho === "pequeno" || card?.tipo === "refactor";

export const abaixo = (a, b) => NIVEIS.indexOf(a) < NIVEIS.indexOf(b);

// Up to the first PR, with the card still moving.
export const ESTADOS_COM_TROCA = Object.freeze(["grill", "spec-para-aprovar", "na-fila", "fazendo", "travou"]);
export const podeTrocarNivel = (card) => !card?.pr && ESTADOS_COM_TROCA.includes(card?.estado);

// Subject (as the owner reads it) -> the path words that give it away.
const ASSUNTOS = Object.entries({
  "login e senha": ["auth", "oauth", "authentication", "authorization", "autenticacao", "autorizacao", "login", "senha", "senhas", "password", "passwords",
    "sessao", "sessoes", "session", "sessions", "segredo", "segredos", "secret", "secrets", "credencial", "credenciais", "credentials", "cifra", "crypto"],
  "permissões": ["permissao", "permissoes", "permission", "permissions", "aprovacao", "approval"],
  deploy: ["deploy"],
  banco: ["migracao", "migracoes", "migration", "migrations"],
});
const OUTRO = "uma parte sensível do projeto";
const WORKFLOWS = ".github/workflows/";
const FORA = /\.(?:css|md|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|otf|eot)$/i;
export const TESTE = /(?:[._-](?:test|spec)\.[a-z]+|^test_[^/]*\.py)$/i;
// "site/server/OAuthClient.mjs" -> site, servidor, o, auth, client, mjs, oauth (the name without splitting capitals also counts).
function palavras(caminho) {
  const limpo = caminho.normalize("NFD").replace(/\p{M}/gu, "");
  const partido = limpo.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  return `${partido} ${limpo}`.toLowerCase().split(/[^a-z]+/).filter(Boolean);
}
const assuntosDe = (caminho) => (caminho.startsWith(WORKFLOWS) ? ["deploy"]
  : ASSUNTOS.filter(([, lista]) => palavras(caminho).some((p) => lista.includes(p))).map(([nome]) => nome));
const prefixo = (p) => String(p).replace(/\\/g, "/").replace(/^(?:\.?\/)+/, "").toLowerCase();

// The paths (relative to the repo) that require the full check. `extras`: prefixes the project adds
// (`esteira.sensivel` of config/cliente.json); under them any file type counts.
export function sensiveis(arquivos, extras = []) {
  const doProjeto = extras.map(prefixo).flatMap((p) => [p, ...prefixosNovos(p)]).filter(Boolean);
  return arquivos.filter((a) => {
    if (doProjeto.some((p) => a.toLowerCase().startsWith(p))) return true;
    const nome = a.split("/").pop();
    if (!a.startsWith(WORKFLOWS) && (FORA.test(nome) || TESTE.test(nome))) return false;
    return assuntosDe(a).length > 0;
  });
}

// What the sensitive files deal with, in one sentence: "login e senha", "permissões e banco".
export function assuntoDe(arquivos) {
  const achados = new Set((arquivos ?? []).flatMap(assuntosDe));
  const nomes = ASSUNTOS.map(([nome]) => nome).filter((n) => achados.has(n));
  return nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes.at(-1)}` : nomes[0] ?? OUTRO;
}
