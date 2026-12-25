import { isIP } from "node:net";

// Did the request come straight from this machine? Only by loopback, never through the tunnel or a proxy (those carry headers of who came from
// outside). Guards the internal routes: an MCP's tools and the Telegram bot.
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];
const CABECALHOS_DE_PROXY = ["cf-connecting-ip", "x-forwarded-for", "x-forwarded-host", "x-forwarded-proto", "x-real-ip", "forwarded"];
const porProxy = (pedido) => CABECALHOS_DE_PROXY.some((h) => pedido.headers?.[h] !== undefined);
export const ehLoopbackDireto = (pedido) => LOOPBACK.includes(pedido.socket?.remoteAddress) && !porProxy(pedido);

// The name the browser arrived with. A site may point its domain to 127.0.0.1 (DNS rebinding) and talk from in here, with
// equal Origin and Host: only the name gives it away. The port does not count, because Docker and the SSH tunnel publish on another. An IP in the address
// bar is never from such a site.
const NOME_DAQUI = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const hostDe = (pedido) => String(pedido.headers?.host ?? "");
export const ehNomeDaInstalacao = (pedido, dominio = null) => NOME_DAQUI.test(hostDe(pedido)) || (Boolean(dominio) && hostDe(pedido).toLowerCase() === dominio);
export const chegouPorIp = (pedido) => isIP(hostDe(pedido).replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1")) !== 0;

// Is the browser of this computer? Through a domain, tunnel, proxy or network IP, no. In the container the requester always arrives by the
// Docker bridge address; there only this computer reaches the port, published on 127.0.0.1 (compose.yml), and whoever comes from the domain brings its Host.
export const ehDesteComputador = (pedido, { docker = false } = {}) => NOME_DAQUI.test(hostDe(pedido))
  && (docker || LOOPBACK.includes(pedido.socket?.remoteAddress)) && !porProxy(pedido);
