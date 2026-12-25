// Project from scratch: the repo question gets the option to create a new repo. The repo is always private, in the owner's GitHub account, and is only
// born when they pick the option with the whole name ("Criar o repo privado dono/nome"). A name typed by hand or already existing becomes
// another question, with the name in view: nothing is created before that yes. Never deletes a repo or creates a public one (ciclo.criarRepo).
import { repoValido } from "./config.mjs";

const semAcento = (t) => String(t ?? "").normalize("NFD").replace(/\p{M}/gu, "");
const PROJETO = "(?:projeto|repo|repositorio|project|repository)", COISA = "(?:projeto|repo|repositorio|app|aplicativo|site|sistema|project|repository|website)";
const PEDE_REPO = new RegExp(`\\b(?:${PROJETO} (?:novo|do zero)|novo ${PROJETO}|new ${PROJETO})\\b`, "i");
const PEDE_COISA = new RegExp(`\\b(?:${COISA} nov[oa]|nov[oa] ${COISA}|new ${COISA}|do zero|from scratch)\\b`, "i");
// `pedeRepo`: really speaks of a new project or repo; beats a repo the request only cites. The other ("um site novo") only adds the option.
export const pedeRepoNovo = (pedido) => PEDE_REPO.test(semAcento(pedido));
export const pedeProjetoNovo = (pedido) => pedeRepoNovo(pedido) || PEDE_COISA.test(semAcento(pedido));

export function nomeLimpo(texto) {
  return semAcento(texto).toLowerCase().replace(/[^a-z0-9._]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[-._]+|[-._]+$/g, "").slice(0, 60).replace(/[-._]+$/, "").replace(/\.git$/, "");
}
const SOLTAS = new Set(("um uma o a os as de do da dos das no na nos nas em para pra por com que e eu me meu minha quero queria preciso crie cria criar faca faz fazer faca comece comeca comecar monte monta montar inicie iniciar "
  + "novo nova zero projeto repo repositorio app aplicativo site sistema privado simples chamado chamada nome the an new project repository create make build from scratch for my called named").split(" "));
// The name the owner gave ("chamado loja-de-cafe", "nome: loja") or the first words of the request that say something.
export function nomeSugerido(pedido) {
  const t = semAcento(pedido), dado = /\b(?:chamad[oa]|com o nome|de nome|nome:|called|named)\s+["'“`]?([A-Za-z0-9][A-Za-z0-9._-]*)/i.exec(t)?.[1];
  if (dado) return nomeLimpo(dado) || "projeto-novo";
  const palavras = (t.split("\n")[0].toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((p) => !SOLTAS.has(p)).slice(0, 4);
  return nomeLimpo(palavras.join("-")) || "projeto-novo";
}

const PREFIXO = "Criar o repo privado ";
export const opcaoDeCriar = (slug) => `${PREFIXO}${slug}`;
const daOpcao = (texto) => { const t = String(texto ?? "").trim(); return t.startsWith(PREFIXO) ? repoValido(t.slice(PREFIXO.length)) : null; };
// "criar loja", "repo novo loja", "novo repo: loja": asks for a new name without being the ready option.
const ESCRITO = /^(?:criar|crie|cria|create|repo novo|novo repo|repositorio novo|novo repositorio|new repo|novo|new)(?:\s+(?:o|um|a|the|new|repo|repositorio|privado|private|chamado|called))*\s*:?\s+([A-Za-z0-9][A-Za-z0-9._\/-]*)$/i;

const NAO = /^(?:nao|no|nenhum|cancela|cancelar|depois)$/i;

export const PERGUNTA_CRIAR = (slug) => `Posso criar o repo privado ${slug} no GitHub?`;
export const PERGUNTA_JA_EXISTE = (slug) => `Já existe o repo ${slug}. Uso ele ou crio outro com outro nome?`;

/**
 * What to do with the answer to the repo question, before the usual path:
 * - null: it is not about a new repo;
 * - { slug }: the repo was created (or already had been, in an answer that crashed midway);
 * - { pergunta }: needs asking again, with { question, options };
 * - { erro }: it did not work, and the question stays open.
 * `aberta`: the question event's data. `eventos`: the card's. `ehSim`: the owner only said "yes" (counts if there is a single create option).
 */
export async function tratarRepoNovo({ escrito, aberta, eventos, ciclo, ehSim = () => false, anotar = async () => {} }) {
  if (typeof escrito !== "string" || !escrito.trim() || !ciclo.criarRepo) return null;
  const todas = (aberta?.perguntas?.[0]?.options ?? []).map((o) => o?.label), opcoes = todas.filter((l) => daOpcao(l)), sim = ehSim(escrito);
  const conta = async () => (await ciclo.contaDoGitHub?.()) || null;
  // Only the option that was on screen counts as a yes (or "yes" when the question only has it): the name they read is what is born.
  const escolhida = opcoes.includes(escrito.trim()) ? escrito.trim() : todas.length === 1 && opcoes.length === 1 && sim ? opcoes[0] : null;
  if (escolhida) {
    const slug = daOpcao(escolhida), feito = eventos.some((e) => e.tipo === "repo-criado" && e.dados?.repo?.toLowerCase() === slug.toLowerCase());
    if (feito) return { slug };
    const r = await ciclo.criarRepo({ nome: slug.split("/")[1], conta: slug.split("/")[0] });
    if (r?.ok) { await anotar("repo-criado", { repo: r.slug }); return { slug: r.slug }; }
    if (r?.existe) return { pergunta: jaExiste(r.existe) };
    return { erro: r?.erro ?? `Não consegui criar o repo ${slug}.` };
  }
  const pedido = daOpcao(escrito)?.split("/")[1] ?? ESCRITO.exec(semAcento(escrito).trim())?.[1]
    ?? (aberta?.novo === true && !sim && !NAO.test(semAcento(escrito).trim()) && /^[\w.-]+$/.test(semAcento(escrito).trim()) ? escrito.trim() : null);
  if (!pedido) return null;
  const nome = nomeLimpo(pedido.split("/").pop()), dono = await conta();
  if (!nome) return null;
  if (!dono) return { erro: "Não achei a conta do GitHub deste servidor para criar o repo." };
  return { pergunta: { question: PERGUNTA_CRIAR(`${dono}/${nome}`), options: [{ label: opcaoDeCriar(`${dono}/${nome}`), description: "Ou escreva outro nome." }], multiSelect: false, header: "Repo" } };
}
const jaExiste = (slug) => {
  const [dono, nome] = slug.split("/"), n = /-(\d+)$/.exec(nome), outro = n ? nome.replace(/-\d+$/, `-${Number(n[1]) + 1}`) : `${nome}-2`;
  return { question: PERGUNTA_JA_EXISTE(slug), options: [{ label: opcaoDeCriar(`${dono}/${outro}`), description: "Ou escreva outro nome." }, { label: slug }], multiSelect: false, header: "Repo" };
};

// The option the first repo question gets when the request is for a new project. Without knowing the account, none.
export async function opcaoDoPedido(pedido, ciclo) {
  if (!pedeProjetoNovo(pedido) || !ciclo.criarRepo) return [];
  const dono = await ciclo.contaDoGitHub?.();
  return dono ? [opcaoDeCriar(`${dono}/${nomeSugerido(pedido)}`)] : [];
}
