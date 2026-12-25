// The <head> asks at once for what the page would fetch in cascade. From far away each round trip costs ~280 ms: the HTML cited
// quadro.js, which imported idioma.mjs, which imported en.mjs, and only then the cards request went out (4.2 s on the first
// opening, on 23 Dec 2026). Here the server, which already knows the module graph (versao-estatica.mjs), writes:
// - <link rel="modulepreload"> of the modules imported by the page scripts, plus the person's language texts;
// - <link rel="preload"> of the CSS pulled by @import;
// - <link rel="preload" as="fetch"> of the /api reads the page ALWAYS does on opening (LEITURAS_CEDO). The browser
//   delivers the response to the page's first fetch for the same address (status and csrf pass as they came, and nothing
//   is kept: the response is no-store), so it is one request, with the same session and the same refusals. Only for
//   Chrome and those using its engine: Safari downloads the no-store preload and asks everything again (WebKit 26.6, 23 Dec 2026).
// They are only links: the CSP (`script-src 'self'`) still has nothing inline.

// The shape each screen accepts in the address. What does not match does not go into the HTML: the page asks its own way, as always.
const AGENTE = /^[a-z0-9][a-z0-9-]{0,40}$/;
const CONVERSA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// The sidebar and bell, on every page (trilho.js, notificacoes.js). Progress stays out: the bar does not read it with the
// page hidden, and the mouse preload on a link opens the page like that.
const DE_TODA_PAGINA = ['/api/perfil', '/api/agentes', '/api/aprovacoes/pendentes'];
// Only what the page ALWAYS asks on opening goes in, with any role: a preloaded unused request is a wasted trip and a console
// warning (pagina-adiantada-layout.test.mjs opens each page and checks both sides).
export const LEITURAS_CEDO = {
  '/': () => ['/api/agentes', '/api/aprovacoes/pendentes', '/api/esteira/esperando', '/api/agente'],
  '/mapa': () => ['/api/estado'],
  '/memoria': () => ['/api/perfil/memoria'],
  '/projetos': () => ['/api/projetos', '/api/skills/lista'],
  '/pessoas': () => ['/api/pessoas', '/api/estado'],
  '/rotinas': () => ['/api/rotinas'],
  // Only the opening without filter: with a filter in the address the page builds its own read.
  '/monitor': (q) => {
    const aba = q.get('aba') ?? '';
    if (['consumo', 'saude', 'atividade'].includes(aba)) return ['/api/estado'];
    return !q.size ? ['/api/monitor?periodo=7'] : q.size === 1 && aba === 'erros' ? ['/api/monitor/erros?periodo=7'] : [];
  },
  '/configuracoes': () => ['/api/configuracoes'],
  '/agentes/novo': () => ['/api/agentes/opcoes'],
  '/vps': () => ['/api/tela/estado'],
  '/whatsapp': () => ['/api/whatsapp/estado'],
  '/quadro': (q) => {
    const bruto = q.get('agente') ?? '';
    if (!bruto) return ['/api/esteira/cards', '/api/esteira/vps'];
    return AGENTE.test(bruto) ? [`/api/esteira/cards?agente=${bruto}`, '/api/esteira/vps', `/api/agentes?id=${bruto}`] : ['/api/esteira/vps'];
  },
  '/agente': (q) => {
    const id = q.get('id') ?? '';
    return AGENTE.test(id) ? [`/api/agentes?id=${id}`, '/api/agentes/opcoes', '/api/rotinas', '/api/pessoas', `/api/agentes/telegram?id=${id}`, `/api/canal-whatsapp?agente=${id}`, `/api/canal-whatsapp/andamento?agente=${id}`] : [];
  },
  '/conversa': (q) => {
    const agente = q.get('agente') ?? '', abrir = q.get('abrir') ?? '';
    const lista = AGENTE.test(agente) && agente !== 'revy' ? [`/api/conversas?agente=${agente}`] : agente || abrir ? [] : ['/api/conversas'];
    return [
      ...(q.get('de') ? [] : ['/api/agente']), // with ?de= the page sends the source screen along
      '/api/agentes', ...(CONVERSA.test(abrir) ? [`/api/conversas?id=${abrir}`] : []), ...lista,
      '/api/agente/andamento', '/api/skills/lista', '/api/projetos',
    ];
  },
};

export function leiturasCedo(caminho, consulta = '') {
  const daPagina = LEITURAS_CEDO[caminho]?.(new URLSearchParams(consulta)) ?? [];
  return [...new Set([...daPagina, ...DE_TODA_PAGINA])];
}

// Chrome, Edge and the desktop app. iPhone Chrome is WebKit and presents itself as CriOS.
export const entregaLeituraCedo = (navegador) => /Chrome\/\d/.test(String(navegador ?? ''));

const MODULO = /<script\b(?=[^>]*\btype="module")[^>]*\bsrc="(\/[^"?]+)"/g;
const CSS = /<link\b(?=[^>]*\brel="stylesheet")[^>]*\bhref="(\/[^"?]+)"/g;
const citados = (html, re) => [...html.matchAll(re)].map((m) => m[1]);

// `html`: the ready page, with the bar, still without `?v=` (versao.marcar marks it later).
export function adiantar(html, { caminho, consulta, idioma, versao, navegador }) {
  const onde = html.indexOf('<title>');
  if (onde < 0) return html;
  // The screen script comes before the bar ones in the HTML and runs without waiting for them: what only the bar uses gives way (matters on an
  // HTTP/1.1 network, with six requests at a time). A screen with the script at the end of the page runs after the bar: then everything counts the same.
  const daBarra = ['/notificacoes.js', '/trilho.js', '/limites-cartao.mjs'];
  const scripts = citados(html, MODULO), daTela = scripts.filter((s) => !daBarra.includes(s));
  const primeiros = versao.fecho(daTela, idioma), todos = versao.fecho([...daTela, ...daBarra.filter((s) => scripts.includes(s))], idioma);
  const telaAntes = scripts.findIndex((s) => daBarra.includes(s)) >= daTela.length;
  const baixa = (sim) => (sim && telaAntes ? ' fetchpriority="low"' : '');
  const leituras = entregaLeituraCedo(navegador) ? leiturasCedo(caminho, consulta) : [];
  const linhas = [
    ...leituras.map((u) => `<link rel="preload" as="fetch" href="${u}" crossorigin="anonymous">`),
    ...versao.fecho(citados(html, CSS)).filter((e) => e.endsWith('.css')).map((e) => `<link rel="preload" as="style" href="${e}">`),
    ...todos.map((e) => `<link rel="modulepreload" href="${e}"${baixa(!primeiros.includes(e))}>`),
  ];
  return `${html.slice(0, onde)}${linhas.join('\n')}\n${html.slice(onde)}`;
}
