// The agents' browser does not open the dashboard: in it the person has the session open, and an agent click would approve its
// own action, turn on a permission or change a password. Applies in every mode (the person's Chrome through the extension, the service's,
// the app's, the VPS's and QA's Chromium) and on both engines.
//
// Playwright's --blocked-origins matches the exact origin and does not look at redirects. This file goes in through --init-page and
// runs inside the MCP, in each tab, before the first action in it:
//   - a request to a dashboard address is cut (page, iframe, fetch, image, new tab), by port and domain, on any
//     host: 127.0.0.1, localhost, network IP, a name pointing here;
//   - what arrives by redirect, or by a port nobody foresaw (SSH tunnel), is recognized by the mark the
//     dashboard server puts on every response (MARCA). The origin goes on the list and the tab goes to about:blank;
//   - each page's script does the same check before its first script, which covers what came from cache.
// An error here makes every browser action fail (Playwright does not leave the tab ready): closes, does not open.
export const MARCA = "revy-painel";
const temMarca = (cabecalho) => new RegExp(`(^|[,\\s])${MARCA}(?=$|[;,\\s])`).test(String(cabecalho ?? ""));
const LOCAL = /^(localhost|.*\.localhost|127\..*|0\.0\.0\.0|\[::\]|\[::1\]|\[::ffff:.*\])$/;

// `origens`: the --blocked-origins list ("http://127.0.0.1:8787;https://painel.exemplo.com"). The dashboard's own port
// blocks on any host; 80 and 443 belong to the whole internet, so there only the listed host or this machine's counts.
export function criarLista(origens = "") {
  const portas = new Set(), hosts = new Set(), exatas = new Set();
  for (const o of String(origens).split(";").filter(Boolean)) {
    let u; try { u = new URL(o); } catch { continue; }
    if (LOCAL.test(u.hostname)) portas.add(u.port || (u.protocol === "https:" ? "443" : "80")); else hosts.add(u.hostname);
  }
  return {
    portas: [...portas], hosts: [...hosts],
    juntar: (url) => { try { exatas.add(new URL(url).origin); } catch { /* no origin */ } },
    bloqueia(url) {
      let u; try { u = new URL(url); } catch { return false; }
      if (!/^(https?|wss?):$/.test(u.protocol)) return false;
      const porta = u.port || (/^(https|wss):$/.test(u.protocol) ? "443" : "80"), host = u.hostname.replace(/\.$/, "");
      return hosts.has(host) || exatas.has(u.origin) || (portas.has(porta) && (!["80", "443"].includes(porta) || LOCAL.test(host)));
    },
  };
}

// Runs on the page, before its scripts (and again on the ones already open). Returns whether the page is the dashboard's.
function naPagina({ portas, hosts, marca }) {
  const porta = location.port || (location.protocol === "https:" ? "443" : "80");
  const marcada = performance.getEntriesByType("navigation").some((n) => (n.serverTiming ?? []).some((s) => s.name === marca));
  const eDoPainel = /^https?:$/.test(location.protocol) && (marcada || hosts.includes(location.hostname) || (portas.includes(porta) && !["80", "443"].includes(porta)));
  if (eDoPainel) { window.stop(); location.replace("about:blank"); }
  return eDoPainel;
}

const prontos = new WeakMap();
// The QA browser is born clean, with nobody's session, and needs to open the dashboard copy the card starts to test Revy
// itself. There the real dashboard's ports and domain count, and the mark does not. configMcpDoQa turns it on, in the MCP process.
export const VARIAVEL_LIMPO = "BRAIN_NAVEGADOR_LIMPO";
const marcaQueVale = (env = process.env) => (env[VARIAVEL_LIMPO] === "1" ? null : MARCA);

async function prepararContexto(context, lista) {
  const marca = marcaQueVale(), dados = { portas: lista.portas, hosts: lista.hosts, marca };
  await context.route((url) => lista.bloqueia(url.href), (rota) => rota.abort("blockedbyclient"));
  await context.addInitScript(naPagina, dados);
  const fugir = (page) => page.goto("about:blank").catch(() => {});
  // A request that came from a redirect does not go through the route above: here the tab leaves before the response arrives.
  context.on("request", (r) => { if (r.isNavigationRequest() && lista.bloqueia(r.url())) paginaDe(r, fugir); });
  context.on("response", (r) => {
    if (!marca || !temMarca(r.headers()["server-timing"])) return;
    lista.juntar(r.url());
    if (r.request().isNavigationRequest()) paginaDe(r.request(), fugir);
  });
}
// frame() throws while the navigation has no tab yet.
const paginaDe = (pedido, fazer) => { try { void fazer(pedido.frame().page()); } catch { /* the page takes care: naPagina */ } };

// --blocked-origins goes on the MCP line in every mode; without it, the default ports.
export function origensDaLinha(argv = process.argv) {
  const i = argv.indexOf("--blocked-origins");
  return i > 0 && argv[i + 1] ? argv[i + 1] : "http://127.0.0.1:8787;http://127.0.0.1:18789;http://127.0.0.1:6080";
}

export default async function travar({ page }, { lista = null } = {}) {
  const context = page.context();
  if (!prontos.has(context)) {
    const l = lista ?? criarLista(origensDaLinha());
    prontos.set(context, { lista: l, pronto: prepararContexto(context, l) });
  }
  const { lista: l, pronto } = prontos.get(context);
  await pronto;
  // The tab already open on the dashboard, or that opened before the lock reached it.
  const url = page.url();
  if (!/^https?:/.test(url)) return;
  const dados = { portas: l.portas, hosts: l.hosts, marca: marcaQueVale() };
  if (l.bloqueia(url) || await page.evaluate(naPagina, dados).catch(() => false)) { l.juntar(url); await sair(page); }
}

// Takes the tab out of the dashboard. Another exit (`fugir`, or the page script) may be in progress: the two navigations cancel each other, and the error
// of one must not leave the whole browser not working. What counts is where the tab stopped; if it has not left yet, it is closed.
async function sair(page) {
  for (let i = 0; i < 5; i++) {
    await page.goto("about:blank").catch(() => {});
    if (page.isClosed() || !/^https?:/.test(page.url())) return;
    await new Promise((ok) => setTimeout(ok, 100));
  }
  await page.close();
}
