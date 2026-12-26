// Cloudflare replaces the body of every 502 and 504 leaving here with its error page, and the dashboard sentence is lost: measured on
// 24 Dec 2026, POST /api/fontes/entrar reached the browser as "502, html, 6471 bytes". On a request that passed through it (cf-ray, which it
// puts on all), both go out as 500, which it delivers whole. On the others the status stays the real one.
export const statusNaCloudflare = (pedido, status) => ((status === 502 || status === 504) && pedido.headers['cf-ray'] !== undefined ? 500 : status);
