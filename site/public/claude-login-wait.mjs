// Claude login that finishes alone: on the person's PC (desktop app, local install) the browser reaches the
// CLI's localhost and the login ends without code. After the link, the screen asks /api/claude-contas/esperar until the
// login ends. On the VPS the CLI waits for the pasted code: the wait goes in parallel and sees the end the same way.
// `pedir(rota, corpo)`: the screen's POST with CSRF. `vivo()`: false to stop (the person cancelled or opened another login).
// Returns the account state ({ estado: 'logado' | … }) when the login ends, or null if it stopped before.
export async function esperarLoginDoClaude({ pedir, nome, vivo = () => true }) {
  while (vivo()) {
    let r;
    // Login closed (409), session dropped or network: the wait stops; the code field stays on screen.
    try { r = await pedir('/api/claude-contas/esperar', { nome }); } catch { return null; }
    if (!vivo()) return null;
    if (r?.fim) return r.estado ?? {};
  }
  return null;
}
