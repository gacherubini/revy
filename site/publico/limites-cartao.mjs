// Limit card: one item per model subscription (Claude, OpenCode Go) at the sidebar foot, above the person:
// the mark, the used percentage of the tightest window and a little bar in the state
// color. Hovering, focusing or tapping opens the glass card beside, with a line per window (5h session,
// week, month). Data from /api/limites (owner only); a subscription the server does not return has no item.
// Several Claude accounts: the card lists all, the default on top marked "in use"; the trail item shows the account
// the owner chose in "Show in menu" (stored on server), or the default.
// A stale read (over 30 min, or a window renewed after it) rereads itself on opening the card: Claude, account by
// account, via /api/limites/atualizar (Refresh rereads all); OpenCode, via ?atualizar=1. Otherwise the page only queries the
// stored one, once a minute: the server reads while Claude is in use (leitura-do-uso.mjs).
// The Conversation model menu shows the same numbers: each paint goes out on the `limites` event, and it asks reread of its
// accounts with `limites-reler`.
import { tx } from './idioma.mjs';
import { nomeDoLogin } from '/claude-code.mjs';
import { linhaDaJanela, maisApertada, lidoHa, precisaLer } from '/limites-formato.mjs';
import { csrfDaRede } from '/pegar-rapido.mjs';
import { guardarTrilho } from '/trilho-guardado.mjs';

const raiz = document.getElementById('limites');
const SVG = 'http://www.w3.org/2000/svg';
// Marks from Simple Icons 16 (CC0). OpenCode is black and white: on the trail follows the text color; on the card, light tablet.
const MARCAS = {
  claude: { vb: '0 0 24 24', cor: '#D97757', d: 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z' },
  opencode: { vb: '-3 -3 30 30', cor: '#000000', mono: true, clara: true, d: 'M22 24H2V0h20zM17 4.8H7v14.4h10z' },
};
const COR = { ok: 'var(--ok)', atencao: 'var(--warn)', cheio: 'var(--error)', sem: 'var(--line-forte)' };
const ESTADO = { ok: '', atencao: tx(', está acabando'), cheio: tx(', acabou'), sem: '' };

const el = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; };
function svg(tag, attrs = {}) { const e = document.createElementNS(SVG, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; }
function desenho(id, { trilho = false } = {}) {
  const m = MARCAS[id], s = svg('svg', { viewBox: m.vb, 'aria-hidden': 'true', class: 'lim-logo' });
  s.append(svg('path', { d: m.d, fill: trilho && m.mono ? 'currentColor' : m.cor }));
  return s;
}
function pastilha(id) { const chip = el('span', 'lim-marca' + (MARCAS[id].clara ? ' clara' : '')); chip.append(desenho(id)); return chip; }
// The account the trail item shows: the one chosen for the menu, otherwise the first (default).
const nomeDe = (p) => p.nome;
const contaDoMenu = (p) => p.contas.find((c) => c.conta && c.conta === p.menu) ?? p.contas[0];

let dados = null, aberto = null, fecharEm = 0, abrirEm = 0;
// Read in progress per provider ({ conta } on Claude) and the last failure, in plain language.
const leitura = { claude: null, opencode: null }, erroDe = { claude: '', opencode: '' };
const cartao = el('div', 'lim-cartao vidro'); cartao.id = 'lim-cartao'; cartao.hidden = true;
cartao.setAttribute('role', 'group');
const MOVEL = matchMedia('(max-width:760px)');

// A window: name, bar and percentage on one line; below the bar, when it renews.
function linhaDe(j, agora) {
  const l = linhaDaJanela(j, agora), li = el('li', 'lim-janela'); li.dataset.estado = l.estado;
  li.setAttribute('aria-label', l.rotulo + (ESTADO[l.estado] ?? ''));
  const barra = el('div', 'lim-barra'), cheio = el('i');
  cheio.style.setProperty('--usado', `${l.usado ?? 0}%`); cheio.style.setProperty('--c', COR[l.estado]);
  barra.append(cheio);
  const partes = [el('span', 'lim-nome', l.nome), barra, el('b', 'lim-pct', l.pct == null ? '–' : `${l.usado}%`)];
  if (l.renova) partes.push(el('span', 'lim-renova', l.renova));
  for (const filho of partes) filho.setAttribute('aria-hidden', 'true');
  li.append(...partes);
  return li;
}

function pintarCartao(p) {
  const agora = Date.now(), lendo = leitura[p.id], varias = p.contas.length > 1, doMenu = contaDoMenu(p);
  const cab = el('div', 'lim-cab');
  const atualizar = el('button', 'lim-atualizar'); atualizar.type = 'button';
  atualizar.setAttribute('aria-label', tx`Atualizar os limites de ${nomeDe(p)}`); atualizar.title = tx('Atualizar');
  // aria-disabled, not disabled: a disabled button loses focus and the keyboard gets lost mid-read.
  if (lendo) { atualizar.setAttribute('aria-disabled', 'true'); atualizar.classList.add('girando'); }
  const ic = svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' }); ic.append(svg('path', { d: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7' }));
  atualizar.append(ic);
  atualizar.addEventListener('click', () => { if (!leitura[p.id]) atualizarProvedor(p.id, { todas: true }); });
  cab.append(pastilha(p.id), el('b', 'lim-titulo', nomeDe(p)), atualizar);
  cartao.setAttribute('aria-label', tx`Limites de ${nomeDe(p)}`);
  cartao.setAttribute('aria-busy', String(Boolean(lendo)));
  const corpo = [cab];
  for (const c of p.contas) {
    const lendoEsta = Boolean(lendo) && (p.id !== 'claude' || lendo.conta === c.conta);
    const bloco = el('section', 'lim-bloco');
    if (varias) {
      // The whole block chooses which account the trail item shows; the chosen takes the filled dot.
      const emUso = c.conta === p.padrao, nome = nomeDoLogin(c.conta), menu = el('button', 'lim-menu'); menu.type = 'button';
      menu.setAttribute('aria-pressed', String(c === doMenu));
      menu.setAttribute('aria-label', c === doMenu ? tx`A conta ${nome} é a que aparece no menu` : tx`Mostrar a conta ${nome} no menu`);
      menu.addEventListener('click', () => { if (c !== doMenu) escolherMenu(c.conta); });
      menu.append(el('i', 'lim-bolinha'), el('b', null, nome));
      if (lendoEsta) menu.append(el('span', 'lim-lendo', tx('lendo…')));
      else if (emUso) menu.append(el('span', 'lim-uso', tx('em uso')));
      bloco.classList.toggle('no-menu', c === doMenu);
      bloco.append(menu); bloco.setAttribute('aria-label', tx`Conta ${nome}${emUso ? tx(', em uso') : ''}`);
    }
    if (!c.janelas.length) bloco.append(el('p', 'lim-vazio', lendoEsta ? tx('Lendo o uso desta conta…') : tx('Ainda sem leitura desta conta.')));
    else { const ul = el('ul', 'lim-janelas'); for (const j of c.janelas) ul.append(linhaDe(j, agora)); bloco.append(ul); }
    corpo.push(bloco);
  }
  // The read age is in the Refresh tip; the foot only shows with error or while reading.
  const lidos = p.contas.map((c) => c.lidoEm).filter(Number.isFinite);
  if (lidos.length) atualizar.title = `${tx('Atualizar')} (${lidoHa(Math.min(...lidos), agora)})`;
  if (erroDe[p.id] || lendo) {
    const pe = el('p', 'lim-lido' + (erroDe[p.id] ? ' erro' : ''), erroDe[p.id] || (p.id === 'claude' && lendo.conta ? tx`Lendo a conta ${nomeDoLogin(lendo.conta)}…` : tx('Lendo agora…')));
    pe.setAttribute('role', 'status'); corpo.push(pe);
  }
  cartao.replaceChildren(...corpo);
}

function posicionar(botao) {
  if (!botao) { cartao.style.removeProperty('--pe'); return; }
  const r = botao.getBoundingClientRect();
  // The card foot aligns with the item foot; if the card is taller than the space, touches the window top.
  cartao.style.setProperty('--pe', `${Math.max(12, innerHeight - r.bottom)}px`);
}

function abrir(id, { foco = false, repintar = false } = {}) {
  clearTimeout(fecharEm); clearTimeout(abrirEm);
  const p = dados?.provedores.find((x) => x.id === id), botao = raiz.querySelector(`[data-provedor="${id}"]`);
  if (!p || !botao) return fechar();
  const novo = aberto !== id;
  aberto = id; pintarCartao(p); cartao.hidden = false;
  for (const b of raiz.querySelectorAll('.lim-botao')) b.setAttribute('aria-expanded', String(b === botao));
  posicionar(botao);
  if (foco) (cartao.querySelector(foco === true ? 'button' : foco) ?? cartao.querySelector('button'))?.focus();
  // Opened now with a stale read: rereads in background and redraws when it arrives.
  if (novo && !repintar && p.contas.some((c) => precisaLer(c))) atualizarProvedor(id, { todas: false });
}
function fechar({ devolver = false } = {}) {
  clearTimeout(fecharEm); clearTimeout(abrirEm);
  const id = aberto; aberto = null; cartao.hidden = true;
  for (const b of raiz.querySelectorAll('.lim-botao')) b.setAttribute('aria-expanded', 'false');
  if (devolver && id) raiz.querySelector(`[data-provedor="${id}"]`)?.focus();
}
const fecharDepois = () => { clearTimeout(abrirEm); clearTimeout(fecharEm); fecharEm = setTimeout(() => fechar(), 220); };

function pintarIcones() {
  // Focus inside the card returns to the same place after repainting: Refresh, or the chosen account's "In menu".
  const ativo = cartao.contains(document.activeElement) ? document.activeElement : null;
  const foco = !ativo ? false : ativo.classList.contains('lim-menu') ? '.lim-menu[aria-pressed=true]' : '.lim-atualizar';
  const lista = dados?.provedores ?? [];
  const botoes = lista.map((p) => {
    const conta = contaDoMenu(p), pior = maisApertada(conta?.janelas), l = pior ? linhaDaJanela(pior, Date.now()) : null;
    const b = el('button', 'lim-botao'); b.type = 'button'; b.dataset.provedor = p.id;
    b.setAttribute('aria-expanded', String(aberto === p.id)); b.setAttribute('aria-controls', 'lim-cartao');
    const deQuem = p.contas.length > 1 && conta?.conta ? tx`, conta ${nomeDoLogin(conta.conta)}` : '';
    b.setAttribute('aria-label', l ? tx`${nomeDe(p)}${deQuem}: ${l.usado}% usado (${l.nome.toLowerCase()})${ESTADO[l.estado] ?? ''}. Ver limites` : tx`${nomeDe(p)}${deQuem}: sem leitura recente. Ver limites`);
    b.dataset.estado = l?.estado ?? 'sem';
    if (leitura[p.id]) b.setAttribute('aria-busy', 'true');
    const tira = el('i', 'lim-tira'), cheio = el('i');
    cheio.style.setProperty('--usado', `${l?.usado ?? 0}%`); cheio.style.setProperty('--c', COR[l?.estado ?? 'sem']);
    tira.append(cheio);
    b.append(desenho(p.id, { trilho: true }), el('span', 'lim-rotulo', l ? `${l.usado}%` : '–'), tira);
    // Mouse: opens on hover and closes on leaving item and card. Touch and keyboard: click toggles.
    b.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'mouse') return; clearTimeout(fecharEm); abrirEm = setTimeout(() => abrir(p.id), aberto ? 0 : 90); });
    b.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') fecharDepois(); });
    b.addEventListener('click', () => (aberto === p.id && !MOVEL.matches && b.matches(':hover') ? null : aberto === p.id ? fechar() : abrir(p.id)));
    b.addEventListener('keydown', (e) => { if (e.key === 'ArrowRight' || (e.key === 'ArrowDown' && MOVEL.matches)) { e.preventDefault(); abrir(p.id, { foco: true }); } });
    return b;
  });
  const noItem = raiz.contains(document.activeElement) ? document.activeElement.dataset.provedor : null;
  raiz.replaceChildren(...botoes);
  if (noItem) raiz.querySelector(`[data-provedor="${noItem}"]`)?.focus({ preventScroll: true });
  raiz.hidden = !botoes.length;
  document.documentElement.style.setProperty('--limites-n', String(botoes.length));
  // CSP blocks style in HTML: in the stored copy, each bar's style goes in data-estilo and trilho-cedo.js applies it by script.
  const copia = raiz.cloneNode(true);
  for (const e of copia.querySelectorAll('[style]')) { e.dataset.estilo = e.getAttribute('style'); e.removeAttribute('style'); }
  guardarTrilho({ limites: botoes.length ? copia.innerHTML : '', limitesN: botoes.length });
  if (aberto && lista.some((p) => p.id === aberto)) abrir(aberto, { foco, repintar: true }); else if (aberto) fechar();
  document.dispatchEvent(new CustomEvent('limites', { detail: { contas: lista.find((p) => p.id === 'claude')?.contas ?? [], lendo: Boolean(leitura.claude) } }));
}

function aceitar(r) { if (r && Array.isArray(r.provedores)) { dados = r; return true; } return false; }
async function carregar() {
  const r = await fetch('/api/limites', { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
  if (!aceitar(r)) dados = null;
  pintarIcones();
}
async function postar(rota, corpo) {
  const r = await fetch(rota, { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': await csrfDaRede() }, body: JSON.stringify(corpo) });
  const resposta = await r.json().catch(() => null);
  return r.ok && aceitar(resposta) ? { ok: true } : { ok: false, erro: typeof resposta?.erro === 'string' ? resposta.erro : '' };
}

async function escolherMenu(conta) {
  erroDe.claude = '';
  const r = await postar('/api/limites/menu', { conta }).catch(() => ({ ok: false, erro: '' }));
  if (!r.ok) erroDe.claude = r.erro || tx('Não consegui trocar a conta do menu agora. Tente de novo.');
  pintarIcones();
}

// Real read. Claude: account by account (the server already reads one per account at a time); `todas` rereads all, otherwise
// only the stale ones (`so`: only these accounts). Each arriving account redraws the card and trail item. Failure becomes a sentence at the card foot.
async function atualizarProvedor(id, { todas, so = null }) {
  if (leitura[id]) return;
  erroDe[id] = '';
  const p = dados?.provedores.find((x) => x.id === id);
  if (!p) return;
  if (id !== 'claude') {
    leitura[id] = {}; pintarIcones();
    const r = await fetch('/api/limites?atualizar=1', { cache: 'no-store' }).then((x) => (x.ok ? x.json() : null)).catch(() => null);
    if (!aceitar(r) || !dados.provedores.find((x) => x.id === id)?.contas[0]?.lidoEm) erroDe[id] = tx('Não consegui ler o OpenCode agora. Tente de novo em instantes.');
    leitura[id] = null; pintarIcones(); return;
  }
  const falhas = [];
  for (const conta of p.contas.filter((c) => (todas || precisaLer(c)) && (!so || so.includes(c.conta))).map((c) => c.conta)) {
    leitura.claude = { conta }; pintarIcones();
    const r = await postar('/api/limites/atualizar', { conta }).catch(() => ({ ok: false, erro: '' }));
    if (!r.ok) falhas.push({ conta, erro: r.erro });
  }
  leitura.claude = null;
  if (falhas.length === 1 && falhas[0].erro) erroDe.claude = tx`Conta ${nomeDoLogin(falhas[0].conta)}: ${falhas[0].erro}`;
  else if (falhas.length && falhas[0].erro && falhas.every((f) => f.erro === falhas[0].erro)) erroDe.claude = tx`Contas ${falhas.map((f) => f.conta).join(', ')}: ${falhas[0].erro}`;
  else if (falhas.length) erroDe.claude = tx`Não consegui ler ${falhas.length === 1 ? tx('a conta') : tx('as contas')} ${falhas.map((f) => f.conta).join(', ')} agora. Tente de novo.`;
  pintarIcones();
}

if (raiz) {
  document.body.append(cartao);
  cartao.addEventListener('pointerenter', () => clearTimeout(fecharEm));
  cartao.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') fecharDepois(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && aberto) { e.preventDefault(); fechar({ devolver: true }); } });
  document.addEventListener('click', (e) => { if (aberto && !cartao.contains(e.target) && !raiz.contains(e.target) && e.target.isConnected) fechar(); });
  // Focus leaving item and card closes (Tab onward).
  document.addEventListener('focusin', (e) => { if (aberto && !cartao.contains(e.target) && !raiz.contains(e.target)) fechar(); });
  addEventListener('resize', () => { if (aberto) posicionar(raiz.querySelector(`[data-provedor="${aberto}"]`)); });
  const primeira = carregar();
  document.addEventListener('limites-reler', async (e) => { await primeira; atualizarProvedor('claude', { todas: false, so: e.detail.contas }); });
  // Queries the stored one every minute with the tab in view: the new read, age and "renews in" count follow time.
  setInterval(() => { if (document.visibilityState === 'visible' && !leitura.claude && !leitura.opencode) carregar(); }, 60_000);
}
