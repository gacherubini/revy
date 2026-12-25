// A skill proposal born in a conversation with the person (`guardarSkill` module): the conversation key comes from the plugin,
// never from the model, and the proposal stays pending to be approved there. The "yes" source (at the end) reads the queue and calls brain.mjs; the rest is pure.
import { pessoaDaEntrada } from "../agente/agentes.mjs";
import { noIdiomaDe, tx, txFrase } from "../comum/texto.mjs";
import { semAcento } from "../comum/util.mjs";

export const PROPOR_SKILL_RE = /^brain_[a-z0-9-]+__(?:propor_skill|recusou_skill)$/;
const TELEGRAM_RE = /^agent:([a-z0-9-]+(?:--[a-z0-9-]+)?):telegram:direct:\d+$/;
const PAINEL_RE = /^agent:([a-z0-9-]+(?:--[a-z0-9-]+)?):explicit:[A-Za-z0-9_.-]+$/;
const SESSAO_RE = /^[0-9a-f-]{36}$/i;
const MAX_CONVERSA = 200;

// before_tool_call hook. Returned params are merged into the call's: omitting does not erase what the model sent,
// so outside the conversation the output is `conversa: null, sessao: null`.
export function paramsComConversa({ toolName, params }, ctx, { ligado = false, delegada = false, rotina = false } = {}) {
  if (!PROPOR_SKILL_RE.test(String(toolName ?? ""))) return undefined;
  const chave = typeof ctx?.sessionKey === "string" ? ctx.sessionKey : "";
  const naConversa = ligado && !delegada && !rotina && !ctx?.jobId && ctx?.trigger !== "cron" && ctx?.trigger !== "heartbeat" && (TELEGRAM_RE.test(chave) || PAINEL_RE.test(chave));
  // The session format is checked on the MCP side (sessaoValida), which is who writes.
  // On Telegram the conversation key is enough (the gateway sessionId may not be a uuid and the MCP would drop the proposal).
  const sessao = typeof ctx?.sessionId === "string" && ctx.sessionId && !TELEGRAM_RE.test(chave) ? ctx.sessionId : null;
  return { params: { ...(params ?? {}), conversa: naConversa ? chave : null, sessao: naConversa ? sessao : null } };
}

// The key has to be of a conversation with the person (dashboard or direct Telegram) and its entry has to be the person's own.
export function conversaValida(conversa, pessoa) {
  if (typeof conversa !== "string" || !conversa || conversa.length > MAX_CONVERSA || typeof pessoa !== "string" || !pessoa) return false;
  const m = TELEGRAM_RE.exec(conversa) ?? PAINEL_RE.exec(conversa);
  return !!m && pessoaDaEntrada(m[1]) === pessoa;
}

// Dashboard key (`agent:<entry>:explicit:<id>`): the <id> is the session itself, so a different session does not count.
export function sessaoDaConversa(conversa, sessao) {
  const m = /^agent:[^:]+:explicit:([^:]+)$/.exec(String(conversa ?? ""));
  return !m || sessao === m[1];
}

export const sessaoValida = (sessao) => sessao == null || (typeof sessao === "string" && SESSAO_RE.test(sessao));

export function textoDaPropostaNaConversa(p, { dono }) {
  return dono
    ? `Proposta ${p.id} da skill ${p.nome} pronta: a pessoa vê o texto inteiro e pode aprovar aqui na conversa. Nada foi gravado ainda. Para ajustar, chame propor_skill de novo com o mesmo nome. Para recusar: no painel, o botão "Não guardar" do cartão; no Telegram, a pessoa responde "não".`
    : `Proposta ${p.id} da skill ${p.nome} enviada ao dono para aprovação; a pessoa vê o texto aqui na conversa. Nada foi gravado ainda.`;
}

// ---------------------------------------------------------------------------
// Source of the Telegram "yes", summary and full text
// ---------------------------------------------------------------------------
// Everything leaving here goes to Telegram as plain text (no parse_mode) and comes from content the model wrote:
// control and format/bidi characters are removed, and each field has a maximum size. What the bot says comes out in the person's language.

export const JANELA_SKILL_MS = 24 * 60 * 60 * 1000;
const MAX_PASSOS = 8;
const MAX_PASSO = 120;
const MAX_CAMPO = 200;
const MAX_TEXTO = 3500;

const cortar = (s, n) => { const l = Array.from(s); return l.length > n ? l.slice(0, n).join("") : s; };
// A single line, without control/bidi/format.
const LIMPAR = new RegExp(`[\\p{Cc}\\p{Cf}\\p{Co}\\p{Cn}\\p{Zl}\\p{Zp}${[0x3164, 0x2800, 0x115f, 0x1160].map((c) => String.fromCodePoint(c)).join("")}]`, "gu");
const semZalgo = (s) => s.replace(/(\p{Mn}{2})\p{Mn}+/gu, "$1");
const linhaLimpa = (s, n = MAX_CAMPO) => cortar(semZalgo(String(s ?? "")).replace(LIMPAR, " ").replace(/\s+/g, " ").trim(), n);
// Several lines: line breaks stay, the rest of the control goes.
const blocoLimpo = (s) => semZalgo(String(s ?? "")).replace(/\r\n?/g, "\n").replace(/[^\S\n]/g, " ").replace(LIMPAR, (c) => (c === "\n" ? c : "")).replace(/ +\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

// The brain.mjs imports are lazy: the gateway plugin loads this module on every tool call.
const brain = () => import("./brain.mjs");

export function fonteDeSkills({ raiz, entrada, chave, agora, relogio = () => agora ?? Date.now(), aprovar, recusar, vista = () => true, marcarVista = () => {} }) {
  const pessoa = pessoaDaEntrada(String(entrada ?? ""));
  // Pending ones of this conversation, of this person, within the window; empty if the person is not an owner.
  const abertas = async () => {
    const { ehDono, filaDe } = await brain();
    if (!pessoa || !conversaValida(chave, pessoa) || !ehDono(raiz, pessoa)) return [];
    const agora = relogio();
    const todas = await filaDe(raiz).daConversa({ conversa: chave });
    return todas.filter((p) => p.tipo === "skill" && p.estado === "pendente" && p.conversa === chave && p.pessoa === pessoa
      && Number.isFinite(Date.parse(p.criadaEm)) && agora - Date.parse(p.criadaEm) <= JANELA_SKILL_MS);
  };
  const diz = (texto) => ({ resposta: noIdiomaDe(pessoa, texto) });
  const naoGuardei = (nome, e) => diz(() => tx`Não guardei a skill ${nome}: ${txFrase(linhaLimpa(e?.message, 160))}`);
  return {
    origem: "skill",
    async candidatos() {
      return (await abertas()).map((p) => ({ id: p.id, origem: "skill", rotulo: `guardar a skill ${linhaLimpa(p.nome, 60)}`, criado: Date.parse(p.criadaEm) }));
    },
    async executar(c, decisao) {
      // Does not trust the stored candidate: checks again that the request is still this person's and this conversation's.
      const p = (await abertas()).find((x) => x.id === c?.id);
      const nome = linhaLimpa(p?.nome ?? c?.rotulo?.replace(/^guardar a skill /, "") ?? "", 60);
      if (!p) return diz(() => tx`Não guardei a skill ${nome}: esse pedido não está mais esperando.`);
      if (decisao === "recusar") {
        try {
          await (recusar ?? (await brain()).recusar)(raiz, p.id, { por: pessoa, motivo: "recusada na conversa" });
        } catch (e) {
          return naoGuardei(nome, e);
        }
        return diz(() => tx`Não guardei a skill ${nome}. Não vou oferecer de novo algo parecido.`);
      }
      // A summary that may never have reached the person: the "yes" shows the summary and writes nothing; the next "yes" writes.
      if (!vista(p.id)) { marcarVista(p.id); return { resposta: resumoDaSkill(p, { podeAprovar: true }) }; }
      try {
        const fazer = aprovar ?? (await brain()).aprovarNaConversa;
        const r = await fazer(raiz, p.id, { por: pessoa, conversa: chave });
        return diz(() => `${tx`Guardei a skill ${nome}. Ela vale para todos os agentes.`}${r?.commit === "pendente" ? ` ${tx("O commit sai na próxima rodada.")}` : ""}`);
      } catch (e) {
        return naoGuardei(nome, e);
      }
    },
  };
}

function secoesDe(conteudo) {
  return String(conteudo ?? "").replace(/\r\n?/g, "\n").split("\n");
}

// Items of the "## Passos" section (without indentation: a sublist does not become a step), the titles of the other sections and how many
// lines with text the summary does not show (what is neither a step item nor a title; `name:` and the `# title` do not count).
function lerSkill(conteudo) {
  const linhas = secoesDe(conteudo);
  const itens = [];
  const outras = [];
  let emPassos = false, achou = false, fora = 0, frontmatter = null;
  let primeira = true, titulo = false;
  for (const l of linhas) {
    const vazia = !l.trim();
    if (primeira && !vazia) { primeira = false; if (l.trim() === "---") { frontmatter = true; continue; } }
    if (frontmatter === true) {
      if (l.trim() === "---") frontmatter = false;
      else if (!/^name\s*:/.test(l) && !vazia) fora++;
      continue;
    }
    if (vazia) continue;
    const h = /^##\s+(.+?)\s*$/.exec(l);
    if (h) {
      emPassos = !achou && /^(passos|steps)$/i.test(h[1]);
      if (emPassos) achou = true;
      else { const t = linhaLimpa(h[1], 40); if (t) outras.push(t); }
      continue;
    }
    if (!titulo && /^#\s+\S/.test(l)) { titulo = true; continue; }
    // A subtitle ends the step list: what comes after it is not a step.
    if (/^#{1,6}\s/.test(l)) emPassos = false;
    const m = emPassos ? /^ ?(?:\d+[.)]|[-*])\s+(.+)$/.exec(l) : null;
    let t = m ? linhaLimpa(m[1].replace(/\*\*|`/g, ""), MAX_PASSO + 1) : "";
    // A long step comes out cut with "…" and counts as text the summary does not show.
    if (Array.from(t).length > MAX_PASSO) { t = `${cortar(t, MAX_PASSO - 1)}…`; fora++; }
    if (t) itens.push(t); else fora++;
  }
  return { itens, outras, fora };
}

export const resumoDaSkill = (p, opcoes) => noIdiomaDe(p?.pessoa, () => resumir(p, opcoes));
function resumir(p, { podeAprovar = false } = {}) {
  const { itens, outras, fora } = lerSkill(p?.conteudo);
  const passos = itens.slice(0, MAX_PASSOS);
  const mais = itens.length - passos.length;
  return [
    tx`Skill nova: ${linhaLimpa(p?.nome, 60)}`,
    tx`Quando usar: ${linhaLimpa(p?.quando)}`,
    tx("Passos:"),
    ...(passos.length ? passos.map((t, i) => `${i + 1}. ${t}`) : [tx("(sem passos)")]),
    ...(mais > 0 ? [mais === 1 ? tx("(+1 passo no texto inteiro)") : tx`(+${mais} passos no texto inteiro)`] : []),
    ...(outras.length ? [tx`Outras seções: ${outras.slice(0, 5).join(", ") + (outras.length > 5 ? ", ..." : "")}`] : []),
    ...(fora > 0 ? [fora === 1 ? tx('(+1 linha fora do resumo: mande "texto inteiro")') : tx`(+${fora} linhas fora do resumo: mande "texto inteiro")`] : []),
    podeAprovar
      ? tx('Responda sim para guardar (vale para todos os agentes) ou diga o que mudar. Mande "texto inteiro" para ver o SKILL.md.')
      : tx("Mandei para o dono aprovar."),
  ].join("\n");
}

export function pedeTextoInteiro(texto) {
  if (typeof texto !== "string" || texto.length > 60) return false;
  const t = semAcento(texto).replace(/[.!?\s]+$/g, "").trim();
  return /^((me )?(manda|mostra) (o )?)?texto inteiro$/.test(t) || /^(mostra|ver) tudo$/.test(t)
    || /^((send|show)( me)? (the )?)?full text$/.test(t) || /^show (me )?everything$/.test(t);
}

// The body goes with a fixed prefix on each line and code header/end: what the agent wrote does not imitate the bot or the "Qual?" list.
export const textoInteiro = (p) => noIdiomaDe(p?.pessoa, () => inteiro(p));
function inteiro(p) {
  const t = blocoLimpo(p?.conteudo);
  const corte = Array.from(t).length > MAX_TEXTO;
  const corpo = (corte ? cortar(t, MAX_TEXTO) : t).split("\n").map((l) => `│ ${l}`).join("\n");
  return `${tx`SKILL.md da skill ${linhaLimpa(p?.nome, 60)} (escrito pelo agente):`}\n${corpo}\n${tx("Fim do SKILL.md.")}${corte ? `\n${tx("… (o resto está no painel, em Esperando você)")}` : ""}`;
}

export function notaDasSkills(propostas, { vista = () => true } = {}) {
  return (propostas ?? []).map((p) => {
    const nome = linhaLimpa(p?.nome, 60);
    return vista(p?.id)
      ? `Proposta de skill ${nome} esperando o "sim" desta conversa (a pessoa recebeu o resumo). O "sim" ou "não" dela decide sozinho. Se ela pedir mudança, chame propor_skill de novo com o mesmo nome.`
      : `Proposta de skill ${nome} esperando o "sim" desta conversa, mas a pessoa ainda não viu o resumo: o primeiro "sim" dela só mostra o resumo e o segundo guarda. Se ela pedir mudança, chame propor_skill de novo com o mesmo nome.`;
  }).join("\n");
}
