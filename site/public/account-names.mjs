// Screen names of accounts and apps. Display only: stored ids and data do not change.
import { tx } from './language.mjs';
const APPS = {
  googledocs: tx('Google Docs'), googlecalendar: tx('Google Calendar'), googlesheets: tx('Google Sheets'), googledrive: tx('Google Drive'),
  googleslides: tx('Google Slides'), gmail: tx('Gmail'), linkedin: 'LinkedIn', github: 'GitHub', notion: tx('Notion'), slack: tx('Slack'), outlook: tx('Outlook'), metaads: tx('Meta Ads'),
};
// Accounts not coming from Composio: the id is the internal name and the label must differ from the app of the same name.
const ESPECIAIS = { navegador: tx('Navegador'), timesheet: tx('Timesheet'), whatsapp: 'WhatsApp' };

// The Connections screen catalog teaches the screen name of apps not above (connected from the catalog).
export const ensinarNomes = (apps) => { for (const a of apps ?? []) if (a?.id && a.nome && !Object.hasOwn(APPS, a.id)) APPS[a.id] = a.nome; };
export const nomeDoApp = (toolkit) => {
  const t = String(toolkit ?? '');
  return APPS[t] ?? t.charAt(0).toUpperCase() + t.slice(1).replaceAll('_', ' ');
};
export const nomeDaConta = (c) => {
  const base = Object.hasOwn(ESPECIAIS, c.id) && c.toolkit === c.id ? ESPECIAIS[c.id] : nomeDoApp(c.toolkit);
  // Personal WhatsApp reads as a sentence: "WhatsApp, ending 1234".
  return c.apelido ? `${base}${c.id === 'whatsapp' && c.toolkit === 'whatsapp' ? ',' : ' ·'} ${c.apelido}` : base;
};
