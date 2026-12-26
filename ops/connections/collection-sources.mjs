// Per-source key of fact collection and the Gmail reader. Drive gets a reader when there is one.
import { join } from 'node:path';
import { gravarAtomico, lerJson } from '../common/util.mjs';
import { criarLeituras } from './composio-mcp.mjs';
import { EMPRESA, ID_CONTA } from './composio-owners.mjs';
import { relativo } from '../common/paths.mjs';
import { fuso } from '../common/timezone.mjs';

export const FONTES = {
  email: { toolkit: 'gmail', nome: 'Email' },
  drive: { toolkit: 'googledrive', nome: 'Drive' },
};

const arquivo = raiz => join(raiz, relativo.coletaFontes);
export const lerChaves = raiz => lerJson(arquivo(raiz), {}) ?? {};

export function gravarChave(raiz, id, ligada, hoje) {
  if (!FONTES[id]) throw new Error('Fonte desconhecida');
  const chaves = lerChaves(raiz);
  chaves[id] = { ...chaves[id], ligada: !!ligada, ligadaEm: chaves[id]?.ligadaEm ?? hoje };
  gravarAtomico(arquivo(raiz), JSON.stringify(chaves, null, 2) + '\n');
  return { mexidos: [relativo.coletaFontes] };
}

export const FILTROS = '-category:promotions -category:social -in:chats -in:spam';
const diaSP = iso => {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: fuso(), year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
const PARECE_HTML = /<(html|head|body|div|p|br|table|span|a)\b/i;
const semTags = s => (PARECE_HTML.test(s)
  ? s.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  : s).replace(/\s+/g, ' ').trim();

// A large response comes without `data`, only with `data_preview`. Without either there is no way to know if the mailbox is empty: throws.
export function lerResposta(r, quem = 'o Gmail') {
  if (r?.isError) throw new Error('Composio recusou a leitura');
  const t = r?.structuredContent ?? r?.content?.find(c => c.type === 'text')?.text;
  const j = typeof t === 'string' ? JSON.parse(t) : t;
  const resp = j?.data?.results?.[0]?.response;
  if (!resp || resp.successful === false) throw new Error(`Composio não leu ${quem}`);
  const d = resp.data ?? resp.data_preview;
  if (!d || typeof d !== 'object') throw new Error(`Composio não leu ${quem}`);
  return { d, previa: !resp.data };
}

export const paraItem = m => ({
  id: m.messageId,
  titulo: m.subject ?? m.preview?.subject ?? '',
  texto: semTags(String(m.messageText || m.preview?.body || '')),
  data: diaSP(m.messageTimestamp),
  url: typeof m.display_url === 'string' && m.display_url.startsWith('https://') ? m.display_url : `https://mail.google.com/mail/u/0/#all/${m.messageId}`,
  de: m.sender ?? '',
});

// One message per call: with more than one Composio returns only the preview, with the text cut.
// Collection writes to shared memory: `conta` is the account chosen for the source, owned by empresa, never personal.
export function adaptadorGmail({ chamar, conta }) {
  // Without an account Composio would use the default account, which may be personal.
  if (typeof conta !== 'string' || !conta) throw new Error('adaptadorGmail: conta da empresa obrigatória.');
  const { executar } = criarLeituras({ tools: ['GMAIL_FETCH_EMAILS'], chamar, conta });
  return {
    async ler({ desde, paginaToken, max }) {
      const query = `after:${desde.replaceAll('-', '/')} ${FILTROS}`;
      const itens = [];
      let token = paginaToken || null;
      let incompleta = false;
      while (itens.length < max) {
        const args = { query, max_results: 1, verbose: true, include_payload: false, ...(token ? { page_token: token } : {}) };
        const { d, previa } = lerResposta(await executar('GMAIL_FETCH_EMAILS', args));
        const achadas = Array.isArray(d.messages) ? d.messages : [];
        if (achadas.length) itens.push(paraItem(achadas[0]));
        // A preview-only response, without token or message, does not prove the mailbox ended: the caller does not advance.
        if (previa && (!achadas.length || !d.nextPageToken)) { incompleta = true; break; }
        const prox = achadas.length ? d.nextPageToken || null : null;
        if (previa && prox === token) { incompleta = true; break; }
        token = prox !== token ? prox : null;
        if (!token) break;
      }
      return { itens, proximo: token, ...(incompleta ? { incompleta: true } : {}) };
    },
  };
}

// Without a company account there is no reader: the source is skipped instead of reading a personal account.
export const adaptadorDe = (id, { chamar, conta }) => id === 'email' && conta ? adaptadorGmail({ chamar, conta }) : null;

// Never chooses the account: reads only the one in `conta`, and only if it is still the company's and of the source app.
export function contaDaColeta(id, chave, contas) {
  const fonte = FONTES[id];
  const conta = chave?.conta;
  if (!fonte || typeof conta !== 'string' || !ID_CONTA.test(conta)) return null;
  return Array.isArray(contas) && contas.some(c => c.id === conta && c.toolkit === fonte.toolkit && c.dona === EMPRESA) ? conta : null;
}

// "Available" = there is a chosen and valid account for the source AND a reader for it already exists. Today only email passes.
export const coletaDisponivel = (id, contas, chave) => !!adaptadorDe(id, { chamar: () => {}, conta: contaDaColeta(id, chave, contas) });
