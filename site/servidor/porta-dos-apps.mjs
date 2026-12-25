// The apps port: the dashboard's second HTTP server, which shows the browser the app opened by "Open the app" (ops/esteira/abrir-app.mjs).
// The app is code the model wrote; on the dashboard origin it would act with the owner's session. So it has another origin, always:
// - on this computer, the same machine under the other name (dashboard on localhost, app on 127.0.0.1, and vice versa) and another port. The cookie does not
//   separate by port, only by name: with the same name, the dashboard one would go along to the app. So the app also cannot know the inside address:
//   a link to localhost:<its port> would take the person, and the dashboard cookie, straight to it. Against an app that does this on purpose no
//   header works: it runs on this computer, and the documentation says so (docs/docker.md);
// - on the server, its own name (PAINEL_APPS_DOMINIO), which arrives by loopback through Caddy or the tunnel.
// One enters with a single-use ticket only the owner session gets from the dashboard; it becomes a cookie valid for that opening and while
// the session counts. The destination is fixed: the open app, on loopback. Nothing in the request chooses where to go.
import { createHash, randomBytes } from 'node:crypto';
import { createServer, request, STATUS_CODES } from 'node:http';
import { ehNomeDaInstalacao } from './loopback.mjs';
import { statusNaCloudflare } from './status-na-cloudflare.mjs';

const ENTRAR = '/__revy/entrar', DE_CASA = '/__revy/';
export const COOKIE_DO_APP = 'revy_app', COOKIE_DO_APP_HTTPS = '__Host-revy-app', COOKIE_DE_QUEM = 'revy_app_de';
const BILHETE_MS = 60_000, MAX_BILHETES = 50, MAX_ENTRADAS = 50, CONECTAR_MS = 5000, RESPONDER_MS = 5 * 60_000, LER_MS = 10_000, CONFERIR_MS = 5000;
// The dashboard's never reach the app, nor does the app write them: on 127.0.0.1 both may have the same host name (server.mjs, COOKIE and neighbors).
// The cf_ ones are the Cloudflare Access login: whoever has them passes the dashboard front door.
const nossoCookie = (nome) => /^painel_/i.test(nome) || /^revy_app/i.test(nome) || /^__(?:Host|Secure)-(?:revy|painel)/i.test(nome) || /^cf_(?:authorization|appsession)$/i.test(nome);
const DE_SALTO = new Set(['connection', 'keep-alive', 'proxy-connection', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade']);
// Who the visitor is and where they came from: the app answers only the owner, and one of them would make it build a wrong address.
const DE_PROXY = /^(?:cf-|x-forwarded-|x-real-ip$|forwarded$|true-client-ip$|cdn-loop$|via$)/;
// They count for more than the app: HSTS and Clear-Site-Data reach the dashboard domain; alt-svc would take the browser to another port.
const SO_DO_APP = new Set(['strict-transport-security', 'clear-site-data', 'alt-svc', 'public-key-pins', 'public-key-pins-report-only']);
const LOOPBACK = /^(?:localhost\.?|127\.0\.0\.1|0\.0\.0\.0|\[::1?\])$/i;

const sha = (t) => createHash('sha256').update(t).digest('hex');
const sortear = () => randomBytes(32).toString('base64url');
const cookiesDe = (cabecalho) => String(cabecalho ?? '').split(';').map((c) => c.trim()).filter(Boolean).map((c) => { const i = c.indexOf('='); return i < 0 ? ['', c] : [c.slice(0, i).trim(), c.slice(i + 1).trim()]; });

// ---------- the headers (pure functions) ----------

const quebrar = (crus) => { const l = []; for (let i = 0; i < crus.length; i += 2) l.push([crus[i], crus[i + 1]]); return l; };
const deSalto = (lista) => new Set([...DE_SALTO, ...lista.filter(([n]) => n.toLowerCase() === 'connection').flatMap(([, v]) => v.split(',').map((x) => x.trim().toLowerCase()))]);

/**
 * The request as the app should see it. `fora`: the origin the browser uses; `porta`: the app's. On this computer it sees the outside address: that is
 * what it builds links with. Over the internet (https) it sees localhost, the name Django, Vite and Next accept without configuration.
 */
export function cabecalhosParaOApp(crus, { fora, porta }) {
  const lista = quebrar(crus), salto = deSalto(lista), dentro = fora.startsWith('https:') ? `http://localhost:${porta}` : fora, saida = [];
  for (const [nome, valor] of lista) {
    const n = nome.toLowerCase();
    if (salto.has(n) || DE_PROXY.test(n) || n === 'host' || n === 'expect') continue;
    if (n === 'cookie') { const c = cookiesDe(valor).filter(([k]) => !nossoCookie(k)).map(([k, v]) => (k ? `${k}=${v}` : v)).join('; '); if (c) saida.push(nome, c); continue; }
    // Django, Vite and Next check both against Host. Another site's passes as it came: the app is who refuses.
    if (n === 'origin') { saida.push(nome, valor === fora ? dentro : valor); continue; }
    if (n === 'referer') { saida.push(nome, valor === fora || valor.startsWith(`${fora}/`) ? dentro + valor.slice(fora.length) : valor); continue; }
    saida.push(nome, valor);
  }
  return ['Host', dentro.slice('http://'.length), ...saida];
}
/** The app's Set-Cookie without reach outside it: without Domain, and never with a name of ours (null). */
export function cookieDoApp(valor) {
  const [par, ...resto] = String(valor).split(';'), nome = par.includes('=') ? par.slice(0, par.indexOf('=')).trim() : '';
  if (!nome || nossoCookie(nome)) return null;
  return [par.trim(), ...resto.map((a) => a.trim()).filter((a) => a && !/^domain\s*(?:=|$)/i.test(a))].join('; ');
}
/** The inside address (localhost:<app port>) becomes again a path of the outside address. The relative one stays as is. */
export function enderecoParaFora(valor, porta) {
  let u;
  try { u = new URL(valor, 'http://relativo.invalid/'); } catch { return valor; } // with base, to also read //localhost:<port>
  if (!/^https?:$/.test(u.protocol) || !LOOPBACK.test(u.hostname) || Number(u.port || (u.protocol === 'https:' ? 443 : 80)) !== porta) return valor;
  return `${u.pathname.replace(/^\/{2,}/, '/')}${u.search}${u.hash}`;
}
// The headers that take the person (or browser) to another address, and where it is in each.
const COM_ENDERECO = {
  location: enderecoParaFora, 'content-location': enderecoParaFora,
  refresh: (v, porta) => v.replace(/^([\s\d.]*[;,\s]\s*(?:url\s*=\s*)?["']?)([^"']+)/i, (_, antes, url) => antes + enderecoParaFora(url, porta)),
  link: (v, porta) => v.replace(/<([^<>]*)>/g, (_, url) => `<${enderecoParaFora(url, porta)}>`),
};
/** The response as the browser should see it. */
export function cabecalhosParaFora(crus, { porta }) {
  const lista = quebrar(crus), salto = deSalto(lista), saida = [];
  for (const [nome, valor] of lista) {
    const n = nome.toLowerCase();
    if (salto.has(n) || SO_DO_APP.has(n)) continue;
    if (n === 'set-cookie') { const c = cookieDoApp(valor); if (c) saida.push(nome, c); continue; }
    saida.push(nome, Object.hasOwn(COM_ENDERECO, n) ? COM_ENDERECO[n](valor, porta) : valor);
  }
  return saida;
}

// ---------- the pages from here ----------

const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const FIXOS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': CSP };
const ESTILO = ':root{color-scheme:light dark}body{display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box;font:600 21px/1.4 system-ui,sans-serif;text-align:center}';
const pagina = (idioma, frase, script = '') => `<!DOCTYPE html><html lang="${idioma === 'en' ? 'en-US' : 'pt-BR'}"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Revy Agents</title><link rel="stylesheet" href="${ENTRAR}.css">${script}<body><p id="frase">${frase}</p></body></html>`;
const FRASES = {
  pt: { abrindo: 'Abrindo o app', abra: 'Abra pelo Revy Agents', parou: 'O app fechou. Abra de novo pelo Revy Agents.' },
  en: { abrindo: 'Opening the app', abra: 'Open it from Revy Agents', parou: 'The app closed. Open it again from Revy Agents.' },
};
// The ticket leaves the address bar before any request. A previous app's service worker is not accepted on the port (below); the one from
// before this rule leaves here.
const SCRIPT = `const bilhete = location.hash.slice(1); history.replaceState(null, '', location.pathname);
const falhou = () => { document.getElementById('frase').textContent = document.documentElement.dataset.abra; };
(async () => {
  try { for (const r of await navigator.serviceWorker?.getRegistrations() ?? []) await r.unregister(); } catch { /* o navegador não tem */ }
  const r = await fetch('${ENTRAR}', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ bilhete }) });
  if (r.ok) location.replace((await r.json()).caminho); else falhou();
})().catch(falhou);`;

/**
 * `alvo()`: { id, chave, host, porta, caminho } of the open app, or null. `tocar(id)`: a request arrived. `dominio`: PAINEL_APPS_DOMINIO.
 * `portaDeFora`: the port the browser sees (Docker publishes on another); without it, the listening one. `idioma()`: the installation's. `lerMs`: how long the
 * ticket body may take; `conferirMs`: how often what is in progress proves the session still counts.
 */
export function criarPortaDosApps({ alvo, tocar = () => {}, dominio = null, dominioDoPainel = null, portaDeFora = null, idioma = () => 'pt', agora = Date.now, lerMs = LER_MS, conferirMs = CONFERIR_MS }) {
  const bilhetes = new Map(), entradas = new Map(), abertos = new Map(); // hash -> { app, validade, vale } | hash -> { app, vale } | id -> sockets
  const https = (pedido) => Boolean(dominio) && String(pedido.headers.host ?? '').toLowerCase() === dominio;
  const origemDe = (pedido) => `${https(pedido) ? 'https' : 'http'}://${pedido.headers.host}`;
  const frases = () => FRASES[idioma() === 'en' ? 'en' : 'pt'];
  let estado = 'fechada', porta = null;
  const emCurso = new Map(); // request passing through -> how to cut it

  /** The entry the request cookie opens: of the current app, with the owner session still valid. */
  function entrada(pedido) {
    const app = alvo(), nome = https(pedido) ? COOKIE_DO_APP_HTTPS : COOKIE_DO_APP;
    if (!app) return null;
    for (const [k, v] of cookiesDe(pedido.headers.cookie)) {
      const e = k === nome ? entradas.get(sha(v)) : null;
      if (e?.app === app.id && e.vale()) return app;
    }
    return null;
  }
  // An open stream (SSE, WebSocket, a large file) makes no new request: it is here that it drops when the owner session ends.
  const conferindo = setInterval(() => { for (const [pedido, cortar] of [...emCurso]) if (!entrada(pedido)) cortar(); }, conferirMs);
  conferindo.unref();
  // From another site with the cookie from here: a neighbor subdomain is "the same site" for SameSite. `null` is the form of a page with
  // Referrer-Policy: no-referrer (Helmet already comes like that); the browser says in Sec-Fetch-Site whether it is the app's own.
  function veioDeFora(pedido) {
    const { origin } = pedido.headers;
    return origin !== undefined && origin !== origemDe(pedido) && !(origin === 'null' && pedido.headers['sec-fetch-site'] === 'same-origin');
  }
  function segurar(id, socket) {
    if (!abertos.has(id)) abertos.set(id, new Set());
    const lista = abertos.get(id); if (lista.has(socket)) return;
    lista.add(socket); socket.once('close', () => { lista.delete(socket); if (!lista.size && abertos.get(id) === lista) abertos.delete(id); });
  }

  const responder = (resposta, status, corpo, cabecalhos = {}) => {
    resposta.writeHead(statusNaCloudflare(resposta.req, status), { ...FIXOS, 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(corpo), ...cabecalhos });
    resposta.end(resposta.req?.method === 'HEAD' ? undefined : corpo);
  };
  // A refused request body is not read: the connection closes.
  const recusar = (resposta, status, frase) => responder(resposta, status, pagina(idioma(), frase), { Connection: 'close' });
  const json = (resposta, status, dados, mais = {}) => responder(resposta, status, JSON.stringify(dados), { 'Content-Type': 'application/json', ...mais });

  function lerCurto(pedido, max = 1024) {
    return new Promise((ok, falha) => {
      let t = '';
      const chega = (porque) => { falha(new Error(porque)); pedido.destroy(); }, prazo = setTimeout(chega, lerMs, 'demorou');
      pedido.setEncoding('utf8');
      pedido.on('data', (d) => { t += d; if (t.length > max) chega('grande'); });
      pedido.on('end', () => { clearTimeout(prazo); ok(t); }); pedido.on('error', falha); pedido.on('close', () => { clearTimeout(prazo); falha(new Error('fechou')); });
    });
  }
  async function trocarBilhete(pedido, resposta) {
    if (pedido.headers.origin !== origemDe(pedido) || String(pedido.headers['content-type']).split(';')[0] !== 'application/json') return json(resposta, 403, {}, { Connection: 'close' });
    let dado = null;
    try { dado = JSON.parse(await lerCurto(pedido))?.bilhete; } catch { /* torto */ }
    const hash = typeof dado === 'string' && /^[\w-]{43}$/.test(dado) ? sha(dado) : null, b = hash ? bilhetes.get(hash) : null, app = alvo();
    if (hash) bilhetes.delete(hash);
    if (!b || b.validade <= agora() || !app || b.app !== app.id || !b.vale()) return json(resposta, 403, {});
    const seguro = https(pedido), valor = sortear(), jaVeio = cookiesDe(pedido.headers.cookie), quem = sha(app.chave).slice(0, 16);
    for (const [k, e] of entradas) if (e.app !== app.id || !e.vale()) entradas.delete(k);
    if (entradas.size >= MAX_ENTRADAS) entradas.delete(entradas.keys().next().value);
    entradas.set(sha(valor), { app: app.id, vale: b.vale });
    const fim = `; Path=/; HttpOnly; SameSite=Lax${seguro ? '; Secure' : ''}`, cookies = [`${seguro ? COOKIE_DO_APP_HTTPS : COOKIE_DO_APP}=${valor}${fim}`, `${COOKIE_DE_QUEM}=${quem}${fim}; Max-Age=31536000`];
    // Another app in this browser: what the previous one stored (localStorage, database, service worker, cache) is not this one's. The same app's stays.
    // Never "cookies": the browser would also erase those of the dashboard domain. On the apps-only name they go one by one; on localhost they may belong to
    // another program of the person, and stay.
    // Two, or a different one: the previous app may have put its own next to ours.
    const de = jaVeio.filter(([k]) => k === COOKIE_DE_QUEM), trocou = de.length !== 1 || de[0][1] !== quem;
    if (trocou && seguro) for (const nome of new Set(jaVeio.map(([k]) => k))) if (nome && !nossoCookie(nome)) cookies.push(`${nome}=; Path=/; Max-Age=0; Secure`);
    return json(resposta, 200, { caminho: app.caminho }, { 'Set-Cookie': cookies, ...(trocou && { 'Clear-Site-Data': '"cache", "storage"' }) });
  }

  function daCasa(pedido, resposta, caminho) {
    if (caminho === ENTRAR && pedido.method === 'POST') return trocarBilhete(pedido, resposta);
    if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return recusar(resposta, 405, frases().abra);
    if (caminho === ENTRAR) return responder(resposta, 200, pagina(idioma(), frases().abrindo, `<script type="module" src="${ENTRAR}.js"></script>`).replace('<html ', `<html data-abra="${frases().abra}" `));
    if (caminho === `${ENTRAR}.js`) return responder(resposta, 200, SCRIPT, { 'Content-Type': 'text/javascript; charset=utf-8' });
    if (caminho === `${ENTRAR}.css`) return responder(resposta, 200, ESTILO, { 'Content-Type': 'text/css; charset=utf-8' });
    return recusar(resposta, 404, frases().abra);
  }

  // The target is always the open app, on loopback. `agent: false`: one connection per request, without leftover from one opening to another.
  const pedirAoApp = (app, pedido, cabecalhos) => request({ host: app.host, port: app.porta, method: pedido.method, path: pedido.url, headers: cabecalhos, agent: false, setHost: false });

  function passar(app, pedido, resposta) {
    tocar(app.id); segurar(app.id, pedido.socket);
    const cabecalhos = cabecalhosParaOApp(pedido.rawHeaders, { fora: origemDe(pedido), porta: app.porta });
    if (pedido.headers['transfer-encoding']) cabecalhos.push('Transfer-Encoding', 'chunked'); // Node reassembles the chunks; without this a DELETE with body would go out without size
    const p = pedirAoApp(app, pedido, cabecalhos);
    let respondeu = false;
    emCurso.set(pedido, () => resposta.destroy());
    const cair = (status) => { p.destroy(); if (resposta.headersSent) resposta.destroy(); else recusar(resposta, status, frases().parou); };
    const conectar = setTimeout(() => cair(504), CONECTAR_MS);
    p.on('socket', (s) => s.once('connect', () => { clearTimeout(conectar); segurar(app.id, s); }));
    p.setTimeout(RESPONDER_MS, () => { if (!resposta.headersSent) cair(504); }); // after it started, an open stream (SSE) may stay quiet
    p.on('response', (r) => {
      respondeu = true;
      // The status phrase does not pass: Node reads from the app what it then refuses to write, and the error would bring down the dashboard. The crooked status, same.
      try { if (r.statusCode < 200) return cair(502); resposta.writeHead(r.statusCode, cabecalhosParaFora(r.rawHeaders, { porta: app.porta })); }
      catch { return cair(502); }
      resposta.flushHeaders();
      r.on('error', () => resposta.destroy()); r.on('aborted', () => resposta.destroy());
      r.pipe(resposta);
    });
    p.on('upgrade', (r, doApp) => { respondeu = true; doApp.destroy(); cair(502); }); // a 101 nobody asked for
    // After the response it rules: an app that refuses a large upload answers and closes before reading it all.
    p.on('error', () => { clearTimeout(conectar); if (!respondeu) cair(502); });
    // Whoever closed the tab does not leave the app working for nothing.
    resposta.on('close', () => { clearTimeout(conectar); emCurso.delete(pedido); p.destroy(); });
    pedido.on('error', () => p.destroy());
    pedido.pipe(p);
  }

  const servidor = createServer({ requestTimeout: 30 * 60_000 }, (pedido, resposta) => {
    // The name the browser used has to be one of ours: a site pointing its domain to 127.0.0.1 does not get in.
    if (!ehNomeDaInstalacao(pedido, dominio)) return recusar(resposta, 421, frases().abra);
    if (!pedido.url.startsWith('/')) return recusar(resposta, 400, frases().abra);
    const caminho = pedido.url.split('?')[0];
    if (caminho.startsWith(DE_CASA)) return Promise.resolve(daCasa(pedido, resposta, caminho)).catch(() => resposta.destroy());
    const app = entrada(pedido);
    if (!app) return recusar(resposta, 401, frases().abra);
    // A service worker would stay on the port after the app closes, answering in place of the next (even the sign-in page). The app opens without it.
    if (pedido.headers['service-worker'] === 'script') return recusar(resposta, 403, frases().abra);
    if (pedido.method !== 'GET' && pedido.method !== 'HEAD' && veioDeFora(pedido)) return recusar(resposta, 403, frases().abra);
    return passar(app, pedido, resposta);
  });
  servidor.on('upgrade', (pedido, socket, cabeca) => {
    socket.on('error', () => socket.destroy());
    const recusado = (status) => { socket.setTimeout(2000, () => socket.destroy()); socket.end(`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? 'Unknown'}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`, () => socket.destroy()); };
    if (!ehNomeDaInstalacao(pedido, dominio) || !pedido.url.startsWith('/')) return recusado(421);
    const app = entrada(pedido);
    if (!app) return recusado(401);
    // The browser always sends Origin here, and SameSite does not separate one subdomain from another.
    if (pedido.headers.origin !== undefined && pedido.headers.origin !== origemDe(pedido)) return recusado(403);
    tocar(app.id); segurar(app.id, socket);
    const cabecalhos = cabecalhosParaOApp(pedido.rawHeaders, { fora: origemDe(pedido), porta: app.porta });
    const p = pedirAoApp(app, pedido, [...cabecalhos, 'Connection', 'Upgrade', 'Upgrade', String(pedido.headers.upgrade)]);
    p.setTimeout(30_000, () => { p.destroy(); recusado(504); });
    p.on('error', () => { if (!socket.destroyed) recusado(502); });
    p.on('response', (r) => { r.resume(); recusado(r.statusCode >= 400 ? r.statusCode : 502); }); // the app did not want to upgrade
    p.on('upgrade', (r, doApp, resto) => {
      p.setTimeout(0); segurar(app.id, doApp);
      const linhas = quebrar(cabecalhosParaFora(r.rawHeaders, { porta: app.porta })).map(([n, v]) => `${n}: ${v}`);
      socket.write(`HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: ${r.headers.upgrade ?? 'websocket'}\r\n${linhas.map((l) => `${l}\r\n`).join('')}\r\n`);
      if (resto.length) socket.write(resto);
      if (cabeca.length) doApp.write(cabeca);
      doApp.on('error', () => doApp.destroy());
      // A side that closes takes the other, after what was already on the way. Without this the app would keep the connection of a closed tab.
      for (const [de, para] of [[doApp, socket], [socket, doApp]]) for (const quando of ['end', 'close']) de.on(quando, () => para.destroySoon());
      // The owner session ended with the tab open: their next message already does not pass, and the app's drops at the next check.
      emCurso.set(pedido, () => socket.destroy());
      socket.on('data', () => { if (entrada(pedido)) tocar(app.id); else socket.destroy(); });
      socket.pipe(doApp); doApp.pipe(socket);
    });
    socket.on('close', () => { emCurso.delete(pedido); p.destroy(); });
    p.end();
  });
  servidor.on('clientError', (e, socket) => { if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n'); });

  return {
    /** Listens. Never rejects: with the port taken the dashboard starts anyway, and the button says (`falta`). */
    escutar: (qual, host = '127.0.0.1') => new Promise((ok) => {
      if (servidor.listening) return ok(true);
      const falhou = (e) => { servidor.off('listening', abriu); estado = 'ocupada'; porta = qual; console.error(`Painel: a porta dos apps (${qual}) não abriu: ${e?.code ?? e?.message}. O "Abrir o app" fica sem funcionar até ela liberar.`); ok(false); };
      const abriu = () => { servidor.off('error', falhou); servidor.on('error', (e) => console.error(`Painel: erro na porta dos apps: ${e?.message ?? e}`)); estado = 'aberta'; porta = servidor.address().port; ok(true); };
      servidor.once('error', falhou); servidor.once('listening', abriu);
      servidor.listen(qual, host);
    }),
    porta: () => porta,
    /**
     * Where this browser reaches the app from: { origem, nome }, or { falta: 'dominio' | 'porta' }. `local`: the dashboard was opened by this
     * computer's name. The app always goes on the other loopback name, so cookies do not mix. `nome`: the Host the app will receive
     * (cabecalhosParaOApp); null, the inside one.
     */
    onde({ host, local }) {
      if (estado !== 'aberta') return { falta: 'porta', porta };
      if (!local) return dominio && dominio !== dominioDoPainel ? { origem: `https://${dominio}`, nome: null } : { falta: 'dominio' };
      const nome = `${/^localhost(?::|$)/i.test(host) ? '127.0.0.1' : 'localhost'}:${portaDeFora ?? porta}`;
      return { origem: `http://${nome}`, nome };
    },
    /** The address that opens the app: the ticket goes after the #, which the browser sends to no server. `vale()`: the session that asked. */
    endereco({ origem }, vale = () => true) {
      const app = alvo(); if (!app) return null;
      for (const [k, b] of bilhetes) if (b.validade <= agora() || b.app !== app.id) bilhetes.delete(k);
      if (bilhetes.size >= MAX_BILHETES) bilhetes.delete(bilhetes.keys().next().value);
      const b = sortear(); bilhetes.set(sha(b), { app: app.id, validade: agora() + BILHETE_MS, vale });
      return `${origem}${ENTRAR}#${b}`;
    },
    /** The opening ended: nobody else enters with what was its, and what was in progress drops. */
    esquecer(id) {
      for (const m of [bilhetes, entradas]) for (const [k, x] of m) if (x.app === id) m.delete(k);
      for (const s of [...(abertos.get(id) ?? [])]) s.destroy();
    },
    fechar: () => new Promise((ok) => { clearInterval(conferindo); if (!servidor.listening) return ok(); servidor.close(() => ok()); servidor.closeAllConnections(); for (const l of abertos.values()) for (const s of [...l]) s.destroy(); }),
  };
}
