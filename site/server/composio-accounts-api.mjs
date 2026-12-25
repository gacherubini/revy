// Composio accounts on the dashboard: several per app, each belonging to the company or to an owner (ops/connections/composio-owners.mjs).
// Only an owner touches them. The personal owner is whoever is signed in and clicked. A non-owner does not pass here (the server bars first).
import { erro } from '../../ops/common/util.mjs';
import { CATALOGO, chamarComposio, garantirCatalogo, listarContas, lerContasSalvas, salvarContas, baixarMarcas, renomearConta, nomeToolkit } from '../../ops/connections/composio.mjs';
import { conectarNaComposio } from '../../ops/connections/source-search.mjs';
import { semLoginPronto } from '../../ops/connections/composio-apps.mjs';
import { EMPRESA, atualizarConta, esquecerConta, validarApelido, apelidoLivre, registrarPendente, desfazerPendente, lerDonas } from '../../ops/connections/composio-owners.mjs';

// What each owner sees: the company's, their own and those without an owner yet (to decide). Another owner's personal one does not appear.
export const visiveisPara = (lista, eu) => lista.filter(c => c.dona === EMPRESA || c.dona === null || c.dona === eu).map(c => ({ ...c, meu: c.dona === eu }));

// `ligado` says whether the people module is on now (read on each request). Off, the dashboard stays as before:
// the list comes out as saved, without owner, and the per-account actions do not exist.
export function criarContasComposio({ raiz, env, buscar, buscarMarcas, ligado = () => true, garantir = garantirCatalogo }) {
  const estado = { lista: lerContasSalvas(raiz), lendo: null };
  const ler = () => estado.lendo ??= listarContas({ raiz, env, buscar })
    .then(async l => { await baixarMarcas({ raiz, slugs: l.map(c => c.toolkit), buscar: buscarMarcas }); return (estado.lista = salvarContas(raiz, l)); },
      () => { throw erro(502, 'Não foi possível consultar a Composio agora. Tente de novo em instantes.'); })
    .finally(() => { estado.lendo = null; });
  // After reading the accounts, discovers in the background the tools of apps without catalog yet and, if `toolkit` came,
  // redoes that app's. Never holds the response or throws: the failure becomes a log line without account data.
  const descobrirDepois = (lista, toolkit) => {
    try {
      const chamar = chamarComposio({ raiz, env, buscar });
      if (!chamar) return;
      const toolkits = [...new Set(lista.map(c => c.toolkit))], forcar = toolkits.includes(toolkit) ? [toolkit] : [];
      Promise.resolve().then(() => garantir({ raiz, chamar, toolkits, forcar })).catch(e => console.error('Composio: descoberta de tools falhou:', String(e?.message ?? e).slice(0, 120)));
    } catch (e) { console.error('Composio: descoberta de tools falhou:', String(e?.message ?? e).slice(0, 120)); }
  };
  const atualizar = (toolkit) => ler().then(l => { descobrirDepois(l, toolkit); return l; });
  // First time with Composio up: migrates the accounts already linked to "company" without waiting for the click.
  const migrarSePreciso = () => { if (ligado() && !lerDonas(raiz).migrado && !estado.lendo) atualizar().catch(() => {}); };

  // The stored list may be from before an owner change (button, migration, manual fix): owner and nickname
  // come from the registry on disk at show time.
  const comRegistro = lista => { const d = lerDonas(raiz); return lista.map(c => { const r = d.contas[c.id]; return r ? { ...c, dona: r.dona, apelido: r.apelido || c.apelido } : c; }); };
  // Off, the saved list may be from when the module was on (with id, owner, nickname): one entry per app comes out,
  // with only toolkit and account, like today's reading; nothing per account reaches the dashboard.
  const comoAntes = lista => lista.filter((c, i) => lista.findIndex(x => x.toolkit === c.toolkit) === i).map(c => ({ toolkit: c.toolkit, conta: c.conta ?? '' }));
  // On with a list saved per app (without `id`), like the one from before turning on the module: rereads the disk (another process may
  // have migrated) and, if the id is still missing, fires the same update as the button, one at a time and at most one per minute.
  const SEM_ID_ESPERA_MS = 60_000;
  const semId = () => estado.lista.length > 0 && estado.lista.some(c => !c.id);
  const garantirPorConta = () => {
    if (!semId()) return;
    estado.lista = lerContasSalvas(raiz);
    if (!semId() || estado.lendo || Date.now() - (estado.tentouEm ?? 0) < SEM_ID_ESPERA_MS) return;
    estado.tentouEm = Date.now();
    atualizar().catch(() => {});
  };
  const vistas = eu => { if (!ligado()) return comoAntes(estado.lista); garantirPorConta(); return visiveisPara(comRegistro(estado.lista), eu); };
  const exigirLigado = () => { if (!ligado()) throw erro(404, 'Página não encontrada.'); };
  const cliente = () => { const c = chamarComposio({ raiz, env, buscar }); if (!c) throw erro(400, 'A Composio não está configurada.'); return c; };
  const daLista = (id, eu) => { const c = vistas(eu).find(x => x.id === id); if (!c) throw erro(404, 'Esta conta não está ligada na Composio.'); return c; };

  // Login link of a new account. `pessoal` = only the signed-in owner uses it; otherwise it is the company's. The nickname goes as alias and matches the owner when the account is born.
  async function adicionar({ toolkit, apelido, pessoal }, eu) {
    exigirLigado();
    if (typeof toolkit !== 'string' || !CATALOGO.includes(toolkit)) throw erro(400, 'App desconhecido.');
    const alias = validarApelido(apelido);
    apelidoLivre(raiz, toolkit, alias);
    const chamar = cliente(), dona = pessoal === true ? eu : EMPRESA;
    registrarPendente(raiz, { toolkit, apelido: alias, dona });
    try { return { url: await conectarNaComposio({ toolkit, chamar, apelido: alias, semLogin: semLoginPronto(raiz, toolkit) }), apelido: alias, dona }; }
    catch (e) { desfazerPendente(raiz, { toolkit, apelido: alias }); throw e; }
  }

  async function renomear({ id, apelido }, eu) {
    exigirLigado();
    const c = daLista(id, eu), alias = validarApelido(apelido);
    if (alias.toLowerCase() !== c.apelido.toLowerCase()) apelidoLivre(raiz, c.toolkit, alias, id);
    try { await renomearConta(cliente(), c.toolkit, id, alias); } catch (e) { throw e.status ? e : erro(502, e.message || 'A Composio não renomeou a conta.'); }
    atualizarConta(raiz, id, { apelido: alias });
    estado.lista = salvarContas(raiz, estado.lista.map(x => x.id === id ? { ...x, apelido: alias, alias } : x));
    return { id, apelido: alias };
  }

  // An account without owner (appeared outside the dashboard) or my personal one may become the company's; without owner may also become mine. A company account does not become personal.
  function definirDona({ id, pessoal }, eu) {
    exigirLigado();
    const c = daLista(id, eu);
    if (c.dona === EMPRESA || (c.dona !== null && c.dona !== eu)) throw erro(400, 'Esta conta já tem dona.');
    if (pessoal === true && c.dona === eu) throw erro(400, 'Esta conta já é sua.');
    const dona = pessoal === true ? eu : EMPRESA;
    atualizarConta(raiz, id, { dona });
    estado.lista = salvarContas(raiz, estado.lista.map(x => x.id === id ? { ...x, dona } : x));
    return { id, dona };
  }

  // After Composio deletes the account (fontes.remover): it vanishes from the registry and the shown list.
  function esquecer(id) {
    if (!ligado()) return;
    esquecerConta(raiz, id);
    estado.lista = salvarContas(raiz, estado.lista.filter(c => c.id !== id));
  }

  return { estado, vistas, atualizar, migrarSePreciso, adicionar, renomear, definirDona, esquecer, visiveisPara, nomeToolkit };
}
