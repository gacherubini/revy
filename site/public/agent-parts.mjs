// Settings accounts in words: grouped by service, one line for each, and what each service starts doing without asking.
// Data only: nothing here touches the DOM.
import { tx } from './language.mjs';
import { nomeDoApp } from './account-names.mjs';

// Two rows of four slots; the last is always the connect one, or "+N" when the services do not fit.
export const CASAS = 8;

// The short name, to fit the slot; the others use the app name.
const CURTOS = { googlecalendar: tx('Agenda'), googledrive: 'Drive', googlesheets: 'Sheets', googledocs: 'Docs', googleslides: 'Slides', navegador: tx('Navegador'), timesheet: tx('Timesheet'), whatsapp: 'WhatsApp', one_drive: 'OneDrive', googleads: tx('Google Ads'), googletasks: tx('Tarefas') };
export const nomeDoServico = (toolkit) => (Object.hasOwn(CURTOS, toolkit) ? CURTOS[toolkit] : nomeDoApp(toolkit));

// `contas`: [{ id, toolkit, apelido, endereco, ligada, perdida }]. `ordem` (Map) keeps each service's position while the page
// is open: connecting an account does not make the slot jump. On opening, those the agent already uses come first.
export function porServico(contas, ordem = new Map()) {
  const grupos = new Map();
  for (const c of contas) { if (!grupos.has(c.toolkit)) grupos.set(c.toolkit, []); grupos.get(c.toolkit).push(c); }
  const usa = (cs) => cs.some((c) => c.ligada || c.perdida);
  for (const [t] of [...grupos].sort((a, b) => usa(b[1]) - usa(a[1]))) if (!ordem.has(t)) ordem.set(t, ordem.size);
  return [...grupos].sort((a, b) => ordem.get(a[0]) - ordem.get(b[0])).map(([toolkit, cs]) => ({ toolkit, nome: nomeDoServico(toolkit), contas: cs, ligadas: cs.filter((c) => c.ligada && !c.perdida).length, perdidas: cs.filter((c) => c.perdida).length }));
}
export function casas(servicos, max = CASAS) {
  if (servicos.length < max) return { visiveis: servicos, resto: 0 };
  return { visiveis: servicos.slice(0, max - 1), resto: servicos.length - (max - 1) };
}

// The name and address of each account of a service. Two accounts that would look equal get their number.
export function linhasDasContas(contas) {
  const linhas = contas.map((c) => {
    const nome = String(c.apelido || c.endereco || nomeDoServico(c.toolkit)).trim(), endereco = c.endereco && c.endereco !== nome ? c.endereco : '';
    return { conta: c, nome, endereco };
  });
  const cara = (l) => `${l.nome}\n${l.endereco}`.toLowerCase(), vistas = new Map(), total = new Map();
  for (const l of linhas) total.set(cara(l), (total.get(cara(l)) ?? 0) + 1);
  return linhas.map((l) => {
    const k = cara(l);
    if (total.get(k) === 1) return l;
    const n = (vistas.get(k) ?? 0) + 1; vistas.set(k, n);
    return { ...l, nome: tx`${l.nome} (conta ${n})` };
  });
}

// Which service an "Always allow" release is of ("composio__gmail_send_email@ca_1" -> "gmail").
export function servicoDaAcao(acao) {
  const [, servidor, tool] = /^(.+?)__(.+)$/.exec(String(acao).split('@')[0]) ?? [];
  if (!servidor) return String(acao).split('_')[0];
  return servidor === 'composio' ? tool.split('_')[0] : servidor.replace(/_.*$/, '');
}
// The sentence comes with the account at the end ("send an email by Gmail (Caixa)"): only the beginning is ours; the account name is the person's.
export function partesDaFrase(frase) {
  const i = String(frase).indexOf(' (');
  return i > 0 && frase.endsWith(')') ? { acao: frase.slice(0, i), conta: frase.slice(i + 2, -1) } : { acao: String(frase), conta: '' };
}
