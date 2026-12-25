// Memory (owner only): the list of what the agent knows about them. The list itself lives in memory-list.js.
import { tx } from './language.mjs';
import { lerJson } from './reply.mjs';
import '/rail.js';
import { mostrarAviso } from '/toast.mjs';
import { montarMemoria } from '/memory-list.js';
import { esperarTela } from '/waiting.mjs';
import { csrfDaRede } from '/quick-fetch.mjs';
// The csrf is the network's (quick-fetch.mjs), never a stored read's. The list does not wait for it to open.
let csrf = '';
csrfDaRede().then((c) => { csrf = c; }).catch(() => {});
async function pedir(rota, corpo) {
  csrf = await csrfDaRede();
  const r = await fetch(rota, { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(corpo) });
  if (r.status === 401) { location.href = '/entrar'; throw new Error(tx('Entre novamente.')); }
  const d = await lerJson(r);
  if (!r.ok) throw new Error(d.erro || tx('Não foi possível salvar. Tente de novo.'));
  return d;
}
await esperarTela(async () => { try {
  await montarMemoria({ pedir, avisar: mostrarAviso, csrf: () => csrf });
  if (document.getElementById('mem').hidden) throw new Error(tx('Não foi possível abrir a memória.'));
} catch (e) { const x = document.getElementById('erro'); x.textContent = e.message || tx('Não foi possível abrir a memória.'); x.hidden = false; } });
