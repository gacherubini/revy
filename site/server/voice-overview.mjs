// Voice conversation overview. On opening the call the server starts fetching what the person usually asks
// (projects, calendar, email) and the browser delivers each layer to Gemini as it arrives.
// The voice answers from there at once and only queries the full agent for detail.
//
// Each source returns `{ fonte, texto }`, short and readable by voice. Failure, delay or missing connection never bring down
// the call: the layer vanishes (no connection) or becomes a line "unavailable now" (error, time).
// Access: a restricted/private project only goes in for whoever can see (podeVer); Composio only for owner.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FILTROS, paraItem } from '../../ops/connections/collection-sources.mjs';
import { chamarComposio } from '../../ops/connections/composio.mjs';
import { criarLeituras } from '../../ops/connections/composio-mcp.mjs';
import { fatosDe } from '../../ops/company/facts.mjs';
import { listarProjetos, podeVer } from '../../ops/company/projects.mjs';
import { contasDoRegistro, contasPermitidas, podeUsar } from '../../ops/connections/composio-owners.mjs';
import { nomeDe } from './profile.mjs';
import { ehObjeto as objeto } from '../../ops/common/util.mjs';
import { fuso } from '../../ops/common/timezone.mjs';

export const LIMITE_CAMADA = 5000;
export const LIMITE_TOTAL = 20000;
export const TEMPO_FONTE_MS = 8000;
const CONTROLES = new RegExp('[\\u0000-\\u0008\\u000b-\\u001f\\u007f-\\u009f\\u2028\\u2029]', 'g');
// Missing connection in the app: the layer is skipped silently (unlike error, which becomes "unavailable").
export class SemConexao extends Error {}

const limpo = (s) => String(s ?? '').replace(CONTROLES, ' ').replace(/\s+/g, ' ').trim();
const corta = (s, n) => { const t = limpo(s); return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t; };

// Cuts at the limit without leaving a line halfway when it can be avoided.
export function limitar(texto, max) {
  const t = String(texto ?? '').trim();
  if (t.length <= max) return t;
  const corte = t.slice(0, max - 1), nl = corte.lastIndexOf('\n');
  return `${(nl > max * 0.5 ? corte.slice(0, nl) : corte).trimEnd()}…`;
}

const data = (iso, opcoes) => { const ms = Date.parse(iso); return Number.isNaN(ms) ? '' : new Intl.DateTimeFormat('pt-BR', { timeZone: fuso(), ...opcoes }).format(new Date(ms)); };
const diaCurto = (iso) => data(iso, { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
const hora = (iso) => data(iso, { hour: '2-digit', minute: '2-digit' });
const dia = (iso) => data(iso, { day: '2-digit', month: '2-digit' });

// ---- Composio read ----
// Success: data.results[0].response.data. Failure: isError, with the reason in data.results[0].error.
export function lerCamadaComposio(r) {
  const t = r?.structuredContent ?? r?.content?.find((c) => c.type === 'text')?.text;
  let j;
  try { j = typeof t === 'string' ? JSON.parse(t) : t; } catch { j = null; }
  const item = j?.data?.results?.[0];
  const motivo = String(item?.error ?? j?.error ?? '');
  if (/no active connection/i.test(motivo)) throw new SemConexao('sem conexão');
  if (r?.isError || !item?.response || item.response.successful === false) throw new Error('a Composio não leu esta fonte');
  const d = item.response.data ?? item.response.data_preview;
  if (!objeto(d) && !Array.isArray(d)) throw new Error('a Composio não leu esta fonte');
  return d;
}

// ---- formatters (pure) ----
export function formatarAgenda(d) {
  const eventos = (Array.isArray(d?.items) ? d.items : []).filter((e) => objeto(e) && e.status !== 'cancelled');
  if (!eventos.length) return 'Nenhum compromisso nos próximos 7 dias.';
  return eventos.map((e) => {
    const ini = e.start?.dateTime ?? e.start?.date ?? '', fim = e.end?.dateTime ?? '';
    const quando = e.start?.dateTime ? `${diaCurto(ini)} ${hora(ini)}${fim ? `–${hora(fim)}` : ''}` : `${dia(ini + 'T12:00:00Z') || limpo(ini)} (dia todo)`;
    const gente = (Array.isArray(e.attendees) ? e.attendees : []).filter((a) => !a?.self).map((a) => limpo(a?.displayName || a?.email)).filter(Boolean).slice(0, 5);
    return `- ${quando}: ${corta(e.summary || 'sem título', 120)}${e.location ? `, em ${corta(e.location, 80)}` : ''}${gente.length ? ` (com ${gente.join(', ')})` : ''}`;
  }).join('\n');
}

export function formatarEmails(d) {
  const msgs = (Array.isArray(d?.messages) ? d.messages : []).filter(objeto);
  if (!msgs.length) return 'Nenhum e-mail novo nos últimos 3 dias.';
  return msgs.map((m) => {
    const i = paraItem(m);
    return `- ${i.data ? `${dia(`${i.data}T12:00:00Z`)} ` : ''}de ${corta(i.de, 60) || 'remetente desconhecido'}, assunto "${corta(i.titulo, 100)}": ${corta(i.texto, 300)}`;
  }).join('\n');
}

// Projects the person sees, with what is alive in each one's MEMORY.md: owner, stage, deadline, pending item.
const TIPOS_PANORAMA = ['responsável', 'etapa', 'prazo', 'pendência'];
export function formatarProjetos(projetos) {
  if (!projetos.length) return 'Nenhum projeto.';
  return projetos.map(({ nome, cliente, fatos }) => {
    const cab = `- ${corta(nome, 80)}${cliente ? ` (cliente ${corta(cliente, 60)})` : ''}`;
    const linhas = fatos.map((f) => `    ${f.tipo}${f.ate ? ` até ${dia(`${f.ate}T12:00:00Z`)}` : ''}: ${corta(f.texto, 160)}`);
    return [cab, ...linhas].join('\n');
  }).join('\n');
}

export function projetosVisiveis(raiz, pessoa) {
  return listarProjetos(raiz).filter((p) => podeVer(raiz, pessoa, `Projects/${p.slug}`)).map((p) => {
    let texto = '';
    try { texto = readFileSync(join(raiz, 'Projects', p.slug, 'MEMORY.md'), 'utf8'); } catch { /* project without memory */ }
    const fatos = fatosDe(texto).filter((f) => TIPOS_PANORAMA.includes(f.tipo) && !f.substituido && !f.resolvido);
    // Stage and owner are unique: the newest fact counts.
    const vistos = new Set();
    const vivos = [...fatos].sort((a, b) => (a.data < b.data ? 1 : -1)).filter((f) => (f.tipo === 'prazo' || f.tipo === 'pendência') || (vistos.has(f.tipo) ? false : vistos.add(f.tipo)));
    return { nome: p.nome || p.slug, cliente: p.cliente ?? '', fatos: vivos.slice(0, 8) };
  });
}

// ---- sources ----
// A source is { id, nome, ler: async () => texto | null }. `ler` may throw SemConexao (layer vanishes) or any error
// (becomes "unavailable"). Empty text vanishes.
export function fontesDaPessoa({ raiz, pessoa, dono, agora = Date.now, chamar, env = process.env }) {
  // The name comes from the profile (or slug): without it the voice called the person by an invented name.
  const fontes = [
    { id: 'pessoa', nome: 'Com quem você fala', ler: async () => `Você está falando com ${nomeDe(raiz, pessoa)}.` },
    { id: 'projetos', nome: 'Projetos', ler: async () => formatarProjetos(projetosVisiveis(raiz, pessoa)) },
  ];
  if (!dono) return fontes;
  // Each source reads all accounts this owner can use (the company ones and theirs: ops/connections/composio-owners.mjs),
  // one call per account, in parallel, with `account`. With more than one account, each block takes the nickname.
  let composio;
  const clienteC = () => { composio ??= chamar ?? chamarComposio({ raiz }); if (!composio) throw new SemConexao("Composio não configurada"); return composio; };
  const contasDe = async (app) => {
    const registro = contasDoRegistro(raiz); // no network; before the migration queries Composio
    return registro ? registro.filter((c) => c.toolkit === app && podeUsar(c, pessoa, dono)) : contasPermitidas(raiz, pessoa, app, { chamar: clienteC(), dono });
  };
  const porConta = async (tool, app, args, formatar) => {
    const c = clienteC(), contas = await contasDe(app);
    if (!contas.length) throw new SemConexao('nenhuma conta liberada');
    const partes = await Promise.allSettled(contas.map(async (k) => formatar(lerCamadaComposio(await criarLeituras({ tools: [tool], chamar: c, conta: k.id }).executar(tool, args)))));
    const ok = partes.flatMap((p, i) => (p.status === 'fulfilled' ? [{ texto: p.value, conta: contas[i] }] : []));
    if (!ok.length) throw partes.find((p) => !(p.reason instanceof SemConexao))?.reason ?? new SemConexao('sem conexão');
    return contas.length === 1 ? ok[0].texto : ok.map(({ texto, conta }) => `Conta "${limpo(conta.apelido)}":\n${texto}`).join('\n\n');
  };
  const agoraMs = agora();
  fontes.push(
    { id: 'agenda', nome: 'Agenda (próximos 7 dias)', ler: () => porConta('GOOGLECALENDAR_EVENTS_LIST', 'googlecalendar', { calendarId: 'primary', timeMin: new Date(agoraMs).toISOString(), timeMax: new Date(agoraMs + 7 * 86400e3).toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 30 }, formatarAgenda) },
    { id: 'email', nome: 'E-mails recentes', ler: () => porConta('GMAIL_FETCH_EMAILS', 'gmail', { query: `newer_than:3d ${FILTROS}`, max_results: 15, verbose: true, include_payload: false }, formatarEmails) },
  );
  return fontes;
}

// ---- execution ----
// Starts all sources at once. Returns the layers in source order; each one's `promessa` never rejects:
// resolves `{ fonte, texto }` or `null` (nothing to show). The total cap counts in arrival order.
export function iniciarPanorama({ fontes, tempoMs = TEMPO_FONTE_MS, limiteCamada = LIMITE_CAMADA, limiteTotal = LIMITE_TOTAL, registrar = (m) => console.error(m), agendar = setTimeout, desagendar = clearTimeout }) {
  let usado = 0;
  return fontes.map((f) => ({
    id: f.id,
    nome: f.nome,
    promessa: (async () => {
      let relogio;
      const limite = new Promise((_, no) => { relogio = agendar(() => no(new Error('tempo esgotado')), tempoMs); relogio?.unref?.(); });
      let texto;
      try { texto = await Promise.race([f.ler(), limite]); }
      catch (e) {
        if (e instanceof SemConexao) return null;
        registrar(`Painel: voz, a fonte ${f.id} não respondeu: ${e?.message ?? e}`);
        texto = `${f.nome} indisponível agora.`;
      } finally { desagendar(relogio); }
      texto = limitar(texto, Math.min(Math.max(limiteCamada, f.limite ?? 0), limiteTotal - usado));
      if (!texto || limiteTotal - usado <= 0) return null;
      usado += texto.length;
      return { fonte: f.nome, texto };
    })().catch(() => null),
  }));
}
