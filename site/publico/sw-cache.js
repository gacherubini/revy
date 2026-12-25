// What the service worker (sw.js) keeps, separated from push to be testable outside the browser (sw-cache.test.mjs runs
// this file in a context with fake `self`, `caches` and `fetch`). Classic script: sw.js loads it by importScripts.
//
// Four caches, all with the version in the name (changing `painel-v1` erases the old on activate):
// - painel-v1-paginas: the dashboard pages' HTML. Opens from stored at once and fetches the new behind (stale-while-
//   revalidate) while its version is the one the server confirmed recently; after a deploy (or without recent
//   confirmation) the network counts, so the page does not open old and reload right after. Reload goes to network. Only keeps 200 responses; 302 (session ended), 401 and 403 erase stored pages and data.
// - painel-v1-arquivos: JS, CSS, image and font with `?v=`. The address changes when content changes, so the stored one holds
//   forever (cache-first). Only keeps what the server told to keep (immutable), and up to three versions per file.
// - painel-v1-versao: the last dashboard version the server said (the page asks every few seconds and warns the
//   worker; every HTML from network also says) and when. On a new version, the bar screens and their files are
//   fetched behind, so the next click opens the new one at once.
// - painel-v1-dados-<session>: the /api reads the page asks via pegar-rapido.mjs. The page handles it;
//   here it is only erased (at /entrar, /sair and when the session drops).
(function (escopo) {
  const VERSAO = 'painel-v1';
  const PAGINAS_CACHE = `${VERSAO}-paginas`, ARQUIVOS = `${VERSAO}-arquivos`, DADOS = `${VERSAO}-dados-`;
  // The dashboard pages (PAGINAS in site/servidor/server.mjs; sw-cache.test.mjs checks the lists match).
  const PAGINAS = ['/', '/mapa', '/conexoes', '/configuracoes', '/ajustes', '/perfil', '/memoria', '/projetos', '/pessoas', '/skill', '/conversa', '/vps', '/whatsapp', '/rotinas', '/monitor', '/quadro', '/prospeccao', '/agentes/novo', '/agente'];
  const VERSIONADO = /^[0-9a-f]{12}$/;
  const VERSOES_POR_ARQUIVO = 3;
  const CONFIRMACAO = `${VERSAO}-versao`, CHAVE_CONFIRMADA = '/__versao-confirmada';
  // The page asks the version every 10 s (pilula-atualizacao.mjs): two lost questions and the confirmation expires.
  const VALE_MS = 25_000;
  // Network too slow: opens the stored one (still a whole version) instead of leaving the screen still.
  const ESPERA_MAXIMA_MS = 4000;
  const MAX_PAGINAS = 20;
  // The dashboard version the page left with (trilho.html, set by the server).
  const versaoDaPagina = (html) => /data-versao="([0-9a-f]{12})"/.exec(html)?.[1] ?? null;
  // The `?v=` the page asks to open: preloaded scripts and modules; with CSS too, what renewing fetches behind.
  const SCRIPTS = /<(?:script\b[^>]*\bsrc|link rel="modulepreload" href)="([^"]+)"/g;
  const TUDO = /<(?:script\b[^>]*\bsrc|link rel="(?:modulepreload|stylesheet)" href|link rel="preload" as="style" href)="([^"]+)"/g;
  function arquivosDaPagina(html, base, re) {
    const saida = new Set();
    for (const [, endereco] of html.matchAll(re)) {
      let url;
      try { url = new URL(endereco, base); } catch { continue; }
      if (VERSIONADO.test(url.searchParams.get('v') ?? '')) saida.add(url.href);
    }
    return saida;
  }

  // What to do with a request: 'pagina', 'arquivo', 'saida' (enter or leave: erases stored) or null (lets pass).
  function tipo(pedido, origem) {
    const url = new URL(pedido.url);
    if (url.origin !== origem) return null;
    if (pedido.mode === 'navigate' && (url.pathname === '/entrar' || url.pathname === '/sair')) return 'saida';
    if (pedido.method !== 'GET') return null;
    if (pedido.mode === 'navigate') return PAGINAS.includes(url.pathname) ? 'pagina' : null;
    if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return null;
    return VERSIONADO.test(url.searchParams.get('v') ?? '') ? 'arquivo' : null;
  }

  // Erases stored pages and data (only what has `?v=` stays, which holds nobody's data).
  async function esquecer(caches) {
    for (const nome of await caches.keys()) if (nome === PAGINAS_CACHE || nome.startsWith(DADOS)) await caches.delete(nome);
  }

  // A response that may become the stored page: 200 from the dashboard itself, without redirect on the way.
  const boaPagina = (r) => r && r.status === 200 && r.type === 'basic' && !r.redirected;

  async function confirmada(caches) {
    try { return await (await (await caches.open(CONFIRMACAO)).match(CHAVE_CONFIRMADA))?.json() ?? null; } catch { return null; }
  }
  async function confirmar(versao, { caches, agora }) {
    await (await caches.open(CONFIRMACAO)).put(CHAVE_CONFIRMADA, new Response(JSON.stringify({ versao, quando: agora() }), { headers: { 'content-type': 'application/json' } }));
  }

  // May the stored one open at once? Needs its scripts in storage and, if the page says the version, it being the one the
  // server confirmed recently.
  async function deAgora(html, base, { caches, agora }) {
    if (!await scriptsGuardados(html, base, caches)) return false;
    const versao = versaoDaPagina(html);
    if (!versao) return true;
    const c = await confirmada(caches);
    return c?.versao === versao && agora() - c.quando < VALE_MS;
  }

  async function pagina(pedido, ctx) {
    const { caches, fetch, depois, esperar } = ctx;
    const cache = await caches.open(PAGINAS_CACHE);
    const guardada = await cache.match(pedido.url);
    const rede = fetch(pedido);
    // The copy leaves before the browser reads the body; keeping (or forgetting) runs behind, without delaying the page.
    depois(rede.then(async (r) => {
      if (boaPagina(r)) {
        const nova = r.clone(), texto = r.clone().text();
        await cache.put(pedido.url, nova);
        const versao = versaoDaPagina(await texto);
        if (versao) await confirmar(versao, ctx);
        return;
      }
      if (r.type === 'opaqueredirect' || [401, 403].includes(r.status)) return esquecer(caches);
    }).catch(() => {}));
    if (!guardada) return rede;
    // Who reloads (F5, pull the screen) wants the current one: after a deploy, the stored one is still the old.
    if (['reload', 'no-cache'].includes(pedido.cache)) return rede.catch(() => guardada);
    const html = await guardada.clone().text().catch(() => null);
    // With a current stored one, opens it: what the network brings counts on the next visit.
    if (html !== null && await deAgora(html, pedido.url, ctx)) return guardada;
    // Stored from before a deploy (opening it would reload the page right after) or from before deploys that already removed
    // some script of it from storage: the server would send the current one at the old address, and the page would join modules of two
    // versions (21 Dec 2026: two trilho.js, and Conversation lost the list and message). Network counts; stored only without it,
    // or with it too slow and the whole old version stored.
    const daRede = rede.then((r) => (r.status >= 500 ? guardada : r), () => guardada);
    if (html === null || !await scriptsGuardados(html, pedido.url, caches)) return daRede;
    return Promise.race([daRede, new Promise((ok) => esperar(() => ok(guardada), ESPERA_MAXIMA_MS))]);
  }

  // New version live (or screen not yet visited): fetches behind its HTML and `?v=` files, so the next click
  // opens from stored. Files enter before the HTML: a page is only stored with all of it. An old page nobody
  // asked for leaves.
  async function renovar(versao, paginas, ctx) {
    const { caches, fetch, origem } = ctx;
    const cache = await caches.open(PAGINAS_CACHE);
    const queridas = new Set(paginas.map((p) => new URL(p, origem)).filter((u) => u.origin === origem && PAGINAS.includes(u.pathname)).map((u) => u.href).slice(0, MAX_PAGINAS));
    const versaoGuardada = async (url) => { const r = await cache.match(url); return r ? versaoDaPagina(await r.text()) : undefined; };
    for (const { url } of await cache.keys()) {
      const v = await versaoGuardada(url);
      if (v && v !== versao && !queridas.has(url)) await cache.delete(url);
    }
    const calmo = { ...ctx, fetch: (pedido, o) => fetch(pedido, { ...o, priority: 'low' }) };
    for (const url of queridas) {
      if (await versaoGuardada(url) === versao) continue;
      const r = await calmo.fetch(url, { headers: { accept: 'text/html' }, credentials: 'same-origin' });
      if (r.redirected) return; // the session ended
      if (!boaPagina(r)) continue;
      const html = await r.clone().text();
      // Two by two and at low priority: all at once, it took the connections of the screen the person is opening.
      const faltam = [...arquivosDaPagina(html, url, TUDO)];
      await Promise.all([0, 1].map(async () => { while (faltam.length) await arquivo(faltam.shift(), calmo); }));
      await cache.put(url, r);
    }
  }

  // What the page warns (pilula-atualizacao.mjs): the version the server just said and, sometimes, the bar screens.
  let renovando = Promise.resolve();
  async function receber(dados, { agora = () => Date.now(), ...resto }) {
    if (dados?.tipo !== 'painel-versao' || !VERSIONADO.test(dados.versao ?? '')) return;
    const ctx = { ...resto, agora };
    await confirmar(dados.versao, ctx);
    if (!Array.isArray(dados.paginas)) return;
    renovando = renovando.then(() => renovar(dados.versao, dados.paginas, ctx)).catch(() => {});
    await renovando;
  }

  // Is every <script src> and preloaded module (<link rel="modulepreload">, which the server writes with the whole graph) with
  // `?v=` of the page in the file storage? (Old CSS and images do not join two modules.) The stored list comes
  // at once: asking one by one would be dozens of disk trips before the page opens.
  async function scriptsGuardados(html, base, caches) {
    const guardados = new Set((await (await caches.open(ARQUIVOS)).keys()).map((k) => k.url));
    for (const url of arquivosDaPagina(html, base, SCRIPTS)) if (!guardados.has(url)) return false;
    return true;
  }

  // `pedido`: the page Request, or the address (renew).
  async function arquivo(pedido, { caches, fetch }) {
    const endereco = pedido.url ?? pedido;
    const cache = await caches.open(ARQUIVOS);
    const guardado = await cache.match(endereco);
    if (guardado) return guardado;
    const r = await fetch(pedido);
    if (r.ok && /immutable/.test(r.headers.get('cache-control') ?? '')) {
      const url = new URL(endereco);
      // Up to VERSOES_POR_ARQUIVO versions of each file; the oldest leaves. Some stay because a page stored from
      // before the deploy still cites its version, and the old module must open with the old HTML.
      const copia = r.clone();
      const mesmas = (await cache.keys()).filter((k) => new URL(k.url).pathname === url.pathname && k.url !== endereco);
      for (const velho of mesmas.slice(0, Math.max(0, mesmas.length - (VERSOES_POR_ARQUIVO - 1)))) await cache.delete(velho);
      await cache.put(endereco, copia);
    }
    return r;
  }

  // Returns the response (promise) or null when the request goes straight to network. `depois(promise)`: the waitUntil.
  // `origem`: the dashboard's (self.location.origin); a request from another site passes straight.
  function responder(pedido, { caches, fetch, origem, depois = () => {}, agora = () => Date.now(), esperar = (f, ms) => setTimeout(f, ms) }) {
    const t = tipo(pedido, origem);
    // Enter or leave: the stored vanishes before the request goes, so the next person opens nothing of the previous.
    if (t === 'saida') return esquecer(caches).then(() => fetch(pedido));
    if (t === 'pagina') return pagina(pedido, { caches, fetch, depois, agora, esperar });
    if (t === 'arquivo') return arquivo(pedido, { caches, fetch });
    return null;
  }

  // On activate: caches of another version leave.
  async function ativar(caches) {
    for (const nome of await caches.keys()) if (nome.startsWith('painel-') && !nome.startsWith(`${VERSAO}-`)) await caches.delete(nome);
  }

  escopo.painelCache = { VERSAO, PAGINAS, PAGINAS_CACHE, ARQUIVOS, DADOS, CONFIRMACAO, VALE_MS, tipo, responder, receber, ativar, esquecer };
})(self);
