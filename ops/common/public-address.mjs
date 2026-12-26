// Address guard: what the engine fetches or has fetched from the internet is never a place on this machine or the home network.
// Used by the Prospecting site reader (ops/prospecting/queue.mjs), web search (ops/connections/web-research.mjs), app
// login (ops/connections/mcp-login.mjs) and app logos (ops/connections/source-search.mjs).
import { lookup as resolverDns } from "node:dns";
import { lookup as resolverPromessa } from "node:dns/promises";
import { request as pedirHttp } from "node:http";
import { request as pedirHttps } from "node:https";
import { BlockList, isIP } from "node:net";
import { Readable } from "node:stream";

const NAO_PUBLICOS = new BlockList();
for (const [rede, prefixo] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.168.0.0", 16], ["224.0.0.0", 3],
]) {
  NAO_PUBLICOS.addSubnet(rede, prefixo, "ipv4");
  // NAT64: on an IPv6-only network every IPv4 site arrives like this, so here the IPv4 inside it is what counts.
  NAO_PUBLICOS.addSubnet(`64:ff9b::${rede}`, 96 + prefixo, "ipv6");
}
for (const [rede, prefixo] of [
  ["::", 96], ["64:ff9b:1::", 48], ["2002::", 16], ["fc00::", 7], ["fe80::", 10], ["fec0::", 10], ["ff00::", 8],
]) NAO_PUBLICOS.addSubnet(rede, prefixo, "ipv6");

/** An IP that may be contacted: not private, loopback, link-local or multicast (IPv4 mapped into IPv6 included). */
export function ehEnderecoPublico(ip) {
  const versao = isIP(String(ip));
  if (!versao) return false;
  try {
    return !NAO_PUBLICOS.check(String(ip), versao === 4 ? "ipv4" : "ipv6");
  } catch {
    return false;
  }
}

/** The `lookup` for `http.request`: resolves the name and hands over only public addresses; with none, the connection fails. */
export function lookupPublico(host, opcoes, cb) {
  if (typeof opcoes === "function") { cb = opcoes; opcoes = {}; }
  resolverDns(host, { ...opcoes, all: true }, (err, enderecos) => {
    if (err) { cb(err); return; }
    const publicos = enderecos.filter((e) => ehEnderecoPublico(e.address));
    if (!publicos.length) { cb(Object.assign(new Error("endereço não público"), { code: "ENDERECO_NAO_PUBLICO" })); return; }
    if (opcoes.all) cb(null, publicos);
    else cb(null, publicos[0].address, publicos[0].family);
  });
}

/** http or https, and a literal IP only if public. The name is left for `lookup`, at connect time. */
export function urlPermitida(texto, base) {
  let u;
  try { u = new URL(texto, base); } catch { return null; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) && !ehEnderecoPublico(host)) return null;
  return u;
}

// Names that only exist on the machine or the home network, even when someone's DNS answers them.
const NOME_INTERNO = /(^|\.)(localhost|local|localdomain|internal|intranet|lan|home|corp|home\.arpa)$/i;
const hostDe = (u) => u.hostname.replace(/^\[|\]$/g, "").replace(/\.+$/, "");
/** Only by what is written, without DNS: non-public IP, single-word name or home network name. */
const ehDeCasa = (host) => (isIP(host) ? !ehEnderecoPublico(host) : !host.includes(".") || NOME_INTERNO.test(host));

/**
 * Checks an address the model asked for, before any request goes out. Returns the URL or `null`. Stricter than `urlPermitida`: no
 * user and password, no single-word name, and the name must resolve only to public addresses (one internal among them already rejects).
 * A name that does not resolve, or DNS that does not answer in time, is also `null`.
 */
export async function urlPublica(texto, { resolver = (host) => resolverPromessa(host, { all: true }), prazoMs = 5000 } = {}) {
  const u = urlPermitida(texto);
  if (!u || u.username || u.password) return null;
  const host = hostDe(u);
  if (ehDeCasa(host)) return null;
  if (isIP(host)) return u;
  let relogio;
  try {
    const enderecos = await Promise.race([resolver(host), new Promise((_, falha) => { relogio = setTimeout(() => falha(new Error("DNS sem resposta")), prazoMs); })]);
    return enderecos.length && enderecos.every((e) => ehEnderecoPublico(e.address)) ? u : null;
  } catch {
    return null;
  } finally {
    clearTimeout(relogio);
  }
}

const REDIRECTS = new Set([301, 302, 303, 307, 308]), MAX_REDIRECTS = 5;
const recusado = () => Object.assign(new Error("endereço não público"), { code: "ENDERECO_NAO_PUBLICO" });

// One request, without following redirects, with the address checked at connect time: DNS cannot answer one thing to the check and
// another to the connection. Node's `fetch` does not accept `lookup`, hence `http.request`.
function pedirPreso(url, { method = "GET", headers, body, signal, lookup = lookupPublico }) {
  return new Promise((ok, falha) => {
    const corpo = body == null ? null : Buffer.from(String(body));
    const cabecalhos = { accept: "*/*", "user-agent": "node", ...Object.fromEntries(new Headers(headers)), "accept-encoding": "identity", ...(corpo && { "content-length": corpo.length }) };
    const req = (new URL(url).protocol === "https:" ? pedirHttps : pedirHttp)(url, { method, agent: false, lookup, signal, headers: cabecalhos }, (res) => {
      try {
        const recebidos = new Headers();
        for (let i = 0; i < res.rawHeaders.length; i += 2) recebidos.append(res.rawHeaders[i], res.rawHeaders[i + 1]);
        const semCorpo = [204, 205, 304].includes(res.statusCode);
        if (semCorpo) res.resume();
        ok(new Response(semCorpo ? null : Readable.toWeb(res), { status: res.statusCode, headers: recebidos }));
      } catch (e) { req.destroy(); falha(e); }
    });
    req.on("error", falha);
    req.end(corpo);
  });
}

/**
 * A `fetch` for an address that came from outside: public places only, on every redirect too. `digitado` is the address the owner typed
 * themselves: its origin is free, and if it is already local (localhost, IP or network name), what it points to is too.
 * `buscar` swaps the request, for tests; the address check still applies. `soHttps`: http is refused, on redirects too.
 */
export function buscaPublica({ digitado, buscar, lookup, soHttps = false } = {}) {
  let origem = null;
  if (digitado) {
    const u = new URL(digitado);
    if (ehDeCasa(hostDe(u))) return buscar ?? fetch;
    origem = u.origin;
  }
  return async (url, opcoes = {}) => {
    let alvo = new URL(url), pedido = opcoes;
    for (let salto = 0; ; salto++) {
      const livre = alvo.origin === origem;
      if (alvo.username || alvo.password || (soHttps && alvo.protocol !== "https:") || (!livre && (!urlPermitida(alvo) || ehDeCasa(hostDe(alvo))))) throw recusado();
      const pedir = buscar ?? (livre ? fetch : pedirPreso);
      const r = await pedir(alvo.href, { ...pedido, redirect: "manual", ...(pedir === pedirPreso && { lookup }) });
      const destino = REDIRECTS.has(r.status) ? r.headers.get("location") : null;
      if (!destino) return r;
      r.body?.cancel().catch(() => {});
      if (salto === MAX_REDIRECTS) throw new Error("redirects demais");
      const proximo = new URL(destino, alvo);
      const headers = Object.fromEntries(new Headers(pedido.headers));
      if (proximo.origin !== alvo.origin) { delete headers.authorization; delete headers.cookie; }
      pedido = { ...pedido, headers };
      if (r.status === 303 || (r.status < 303 && pedido.method === "POST")) {
        delete headers["content-type"];
        pedido = { ...pedido, method: "GET", body: undefined };
      }
      alvo = proximo;
    }
  };
}
