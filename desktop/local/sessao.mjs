// Mode B pieces main.mjs uses that can be tested without Electron.

// Set-Cookie of dashboard POST /entrar → cookies for session.cookies.set (only name=value, Path, HttpOnly, SameSite and Max-Age).
export function cookiesDoLogin(cabecalhos, origem, { agora = Date.now() } = {}) {
  return cabecalhos.map((linha) => {
    const [par, ...atributos] = String(linha).split(";").map((p) => p.trim());
    const i = par.indexOf("=");
    const cookie = { url: origem, name: par.slice(0, i), value: par.slice(i + 1), path: "/", httpOnly: false, sameSite: "lax" };
    for (const a of atributos) {
      const [nome, valor] = a.split("=");
      if (/^httponly$/i.test(nome)) cookie.httpOnly = true;
      if (/^max-age$/i.test(nome)) cookie.expirationDate = Math.floor(agora / 1000) + Number(valor);
      if (/^path$/i.test(nome)) cookie.path = valor;
    }
    return cookie;
  }).filter((c) => c.name);
}

// Swaps a ticket for session cookies. Its hash reaches dashboard by another path and may lag: tries some seconds.
// `cookie`: the session leaving in place of the new.
export async function entrarComBilhete(origem, bilhete, { cookie = "", buscar = fetch, vezes = 20, pausaMs = 250 } = {}) {
  for (let vez = 1; ; vez++) {
    const r = await buscar(`${origem}/entrar/bilhete`, {
      method: "POST", redirect: "manual", signal: AbortSignal.timeout(10_000),
      headers: { origin: origem, "content-type": "application/x-www-form-urlencoded", ...(cookie && { cookie }) }, body: new URLSearchParams({ bilhete }).toString(),
    });
    const cookies = cookiesDoLogin(r.headers.getSetCookie(), origem);
    if (r.status === 303 && cookies.some((c) => c.name === "painel_sessao")) return cookies;
    if (vez >= vezes) throw new Error(`o painel respondeu ${r.status}`);
    await new Promise((ok) => setTimeout(ok, pausaMs));
  }
}
