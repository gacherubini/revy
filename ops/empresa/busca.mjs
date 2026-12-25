// Word search (company agent spec, section 4): the brain folder, the text of project
// files (PDF, docx, xlsx, pptx, csv) and the conversation history. It is a Portuguese `tsvector` in Postgres,
// the same criterion as the `mensagens` index. The folder index is rebuilt by the timer when the git HEAD changes.
import { spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { lerDocumento } from "../arquivos/documentos.mjs";
import { PERFIL_REFLEXAO, lerPessoas } from "../pessoas/pessoa.mjs";
import { PASTAS_INTERNAS } from "../comum/caminhos.mjs";
import { podeVer } from "./projetos.mjs";
import { doAgenteNoPedido, restritoNoPedido } from "./projetos-do-agente.mjs";
import { antesDaPerda } from "./projeto-perdido.mjs";
import { RESPOSTA_COM_WHATSAPP } from "../conexoes/whatsapp-pessoal/rastro.mjs";
import { semAcento as normalizar } from "../comum/util.mjs";
import { fuso } from "../comum/fuso.mjs";
import { FROM_STRANGERS } from "../open-source/store.mjs";

export const MAX_RESULTADOS = 10;
const CANDIDATOS = 100;
const MAX_TRECHO = 240;
const PASTAS = ["Spaces", "Projects", "Resources", "Skills", "Archives"];
const ARQUIVO_DE_RAIZ = /^[A-Z][A-Z_]*\.md$/;
const EXTENSOES = new Set(["md", "txt", "csv", "pdf", "docx", "xlsx", "pptx"]);
const COM_LINHA = new Set(["md", "txt", "csv"]);
export const SEM_BANCO = "Não consegui buscar agora: o banco está fora do ar. Avise o dono.";

const extensao = (n) => n.split(".").pop().toLowerCase();

// The files search reaches: the same places as `ler`. Hidden folders and links stay out;
// `_indice.md` too (it is navigation and carries other projects' lines).
export function arquivosIndexaveis(raiz) {
  const achados = [];
  const andar = (rel) => {
    let itens;
    try { itens = readdirSync(join(raiz, rel), { withFileTypes: true }); } catch { return; }
    for (const d of itens) {
      if (d.name.startsWith(".")) continue;
      const caminho = `${rel}/${d.name}`;
      if (d.isDirectory()) andar(caminho);
      else if (d.isFile() && d.name !== "_indice.md" && EXTENSOES.has(extensao(d.name))) achados.push(caminho);
    }
  };
  for (const n of readdirSync(raiz, { withFileTypes: true })) {
    if (PASTAS_INTERNAS.includes(n.name)) continue;
    else if (n.isFile() && ARQUIVO_DE_RAIZ.test(n.name)) achados.push(n.name);
    else if (n.isDirectory() && PASTAS.includes(n.name)) andar(n.name);
  }
  return achados.sort();
}

export function cabecaDoGit(raiz) {
  const r = spawnSync("git", ["rev-parse", "HEAD"], { cwd: raiz, encoding: "utf8", timeout: 10_000 });
  return r.status === 0 ? r.stdout.trim() : null;
}

// Brings the index up to date. If HEAD is the same already indexed, does nothing. Otherwise sweeps the folder and extracts text
// only from files whose size or date changed; what vanished leaves the index. A file that does not open (scanned,
// protected PDF) stays out and does not stop the run.
export async function atualizarIndice({ raiz, banco, cabeca = cabecaDoGit(raiz) }) {
  const estado = (await banco.consultar("select valor from busca_estado where chave = 'cabeca'")).rows[0]?.valor;
  if (cabeca && estado === cabeca) return { pulado: true, indexados: 0, removidos: 0 };
  const conhecidos = new Map((await banco.consultar("select caminho, assinatura from busca_arquivos")).rows.map((r) => [r.caminho, r.assinatura]));
  const agora = arquivosIndexaveis(raiz);
  let indexados = 0;
  for (const caminho of agora) {
    const st = statSync(join(raiz, caminho));
    const assinatura = `${st.size}:${Math.floor(st.mtimeMs)}`;
    if (conhecidos.get(caminho) === assinatura) continue;
    let texto;
    try { texto = await lerDocumento({ raiz, pessoa: PERFIL_REFLEXAO, caminho }); } catch { texto = null; }
    if (!texto?.trim()) {
      await banco.consultar("delete from busca_arquivos where caminho = $1", [caminho]);
      continue;
    }
    await banco.consultar(
      "insert into busca_arquivos (caminho, assinatura, texto) values ($1, $2, $3) on conflict (caminho) do update set assinatura = $2, texto = $3, indexado = now()",
      [caminho, assinatura, texto.replaceAll("\u0000", "")],
    );
    indexados++;
  }
  const presentes = new Set(agora);
  const sumidos = [...conhecidos.keys()].filter((c) => !presentes.has(c));
  if (sumidos.length) await banco.consultar("delete from busca_arquivos where caminho = any($1::text[])", [sumidos]);
  // Without git (test root) HEAD is empty: the index is marked done and the next run sweeps again.
  await banco.consultar("insert into busca_estado (chave, valor) values ('cabeca', $1) on conflict (chave) do update set valor = $1", [cabeca ?? ""]);
  return { pulado: false, indexados, removidos: sumidos.length };
}

// The first line that has some of the words (by prefix, since Portuguese inflects); if none, the first.
function trechoDe(texto, consulta) {
  const termos = normalizar(consulta).split(/[^a-z0-9]+/).filter((t) => t.length >= 2).map((t) => t.slice(0, Math.max(4, t.length - 2)));
  const linhas = texto.split("\n");
  let i = linhas.findIndex((l) => { const n = normalizar(l); return termos.some((t) => n.includes(t)); });
  if (i < 0) i = linhas.findIndex((l) => l.trim());
  if (i < 0) return { linha: 1, trecho: "" };
  const limpa = linhas[i].replace(/\s+/g, " ").trim();
  return { linha: i + 1, trecho: limpa.length > MAX_TRECHO ? `${limpa.slice(0, MAX_TRECHO)}…` : limpa };
}

// AND between words; if nothing has all, OR.
const CONSULTA_E = "plainto_tsquery('portuguese', $1)";
const CONSULTA_OU = "replace(plainto_tsquery('portuguese', $1)::text, ' & ', ' | ')::tsquery";

async function nosArquivos({ raiz, pessoa, banco, texto }) {
  for (const consulta of [CONSULTA_E, CONSULTA_OU]) {
    // A hundred at a time until the cap is filled: what the person or agent does not see, ahead, does not hide what they do see.
    const vistos = [];
    for (let pulo = 0, cheia = true; cheia && vistos.length < MAX_RESULTADOS; pulo += CANDIDATOS) {
      const { rows } = await banco.consultar(
        `select caminho, texto from busca_arquivos where to_tsvector('portuguese', texto) @@ ${consulta}
         order by ts_rank(to_tsvector('portuguese', texto), ${consulta}) desc, caminho limit ${CANDIDATOS} offset ${pulo}`,
        [texto],
      );
      vistos.push(...rows.filter((r) => podeVer(raiz, pessoa, r.caminho)));
      cheia = rows.length === CANDIDATOS;
    }
    if (vistos.length) {
      return vistos.slice(0, MAX_RESULTADOS).map((r) => {
        const { linha, trecho } = trechoDe(r.texto, texto);
        // A line only where it exists in the real file; in a PDF the text is extracted and the line would say nothing.
        return `${r.caminho}${COM_LINHA.has(extensao(r.caminho)) ? ` (linha ${linha})` : ""}: ${trecho}`;
      });
    }
  }
  return [];
}

const ehDono = (raiz, pessoa) => lerPessoas(raiz)[pessoa]?.dono === true;
const dia = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: fuso() }).format(d);

async function nasConversas({ raiz, pessoa, banco, texto }) {
  const dono = ehDono(raiz, pessoa);
  // An agent that does not see all projects finds only its own conversation, and of a project it sees: another agent's would tell the rest.
  const pares = restritoNoPedido(raiz) ? (await banco.consultar("select distinct agente, projeto from conversas")).rows.filter((c) => doAgenteNoPedido(raiz, c)) : null;
  if (pares && !pares.length) return [];
  // And one started after it lost a project: an earlier one may have what it read. The peers are all of the same agent.
  let corte;
  try { corte = pares ? antesDaPerda(raiz, pares[0].agente) : { perdeu: 0, cortadas: [] }; } catch { return []; }
  for (const consulta of [CONSULTA_E, CONSULTA_OU]) {
    const { rows } = await banco.consultar(
      `select m.texto, c.titulo, c.pessoa, c.atualizada from mensagens m join conversas c on c.id = m.conversa
       where to_tsvector('portuguese', m.texto) @@ ${consulta} and not c.oculta and ($2::boolean or c.pessoa = $3) and not ${RESPOSTA_COM_WHATSAPP} and not ${FROM_STRANGERS}
         and ($4::jsonb is null or $4::jsonb @> jsonb_build_array(jsonb_build_object('agente', c.agente, 'projeto', c.projeto)))
         and c.criada > to_timestamp($5::float8 / 1000) and not c.id::text = any($6::text[])
       order by ts_rank(to_tsvector('portuguese', m.texto), ${consulta}) desc, c.atualizada desc limit ${MAX_RESULTADOS}`,
      [texto, dono, pessoa, pares && JSON.stringify(pares), corte.perdeu, corte.cortadas],
    );
    if (rows.length) {
      return rows.map((r) => `conversa "${r.titulo || "sem título"}" (${dia(r.atualizada)}${dono ? `, ${r.pessoa}` : ""}): ${trechoDe(r.texto, texto).trecho}`);
    }
  }
  return [];
}

// `onde`: "empresa" (folder and files), "conversas", or empty for both. Database down becomes a sentence, not an error.
export async function buscar({ raiz, pessoa, abrirBanco, texto, onde }) {
  const termo = String(texto ?? "").trim();
  if (!termo) throw new Error("texto: diga o que buscar");
  if (onde !== undefined && onde !== null && onde !== "" && !["empresa", "conversas"].includes(onde)) throw new Error('onde: use "empresa" ou "conversas" (ou deixe vazio para os dois)');
  let arquivos = [], conversas = [];
  try {
    const banco = await abrirBanco();
    if (onde !== "conversas") {
      // Index never built: the timer has not run yet, and "not found" would be a lie.
      const feito = (await banco.consultar("select 1 from busca_estado where chave = 'cabeca'")).rowCount > 0;
      if (!feito) await atualizarIndice({ raiz, banco });
      arquivos = await nosArquivos({ raiz, pessoa, banco, texto: termo });
    }
    if (onde !== "empresa") conversas = await nasConversas({ raiz, pessoa, banco, texto: termo });
  } catch (e) {
    if (e?.status === 503) return SEM_BANCO;
    throw e;
  }
  // Interleaves (files first) up to the cap, so one source does not hide the other.
  const todos = [];
  for (let i = 0; todos.length < MAX_RESULTADOS && (i < arquivos.length || i < conversas.length); i++) {
    if (arquivos[i]) todos.push(arquivos[i]);
    if (conversas[i] && todos.length < MAX_RESULTADOS) todos.push(conversas[i]);
  }
  if (!todos.length) return `Não achei "${termo}". Sem resultado, não há fonte para citar.`;
  return todos.map((l) => `- ${l}`).join("\n");
}
