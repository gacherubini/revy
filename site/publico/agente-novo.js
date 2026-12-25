// New agent screen: the big character on the left and, on the right, two steps on the same grid (character and work; accounts and reasoning).
import { locale, tx } from './idioma.mjs';
import { NOMES_DOS_PERSONAGENS, REPOSITORIO, avisoDoModelo, dadosDoNovo, inicialDoModelo, limiteInstrucoes, moldesDoNovo, nomeDoTipo, pastilhaDaConta, primeiraFrase, textoDoMolde } from '/agente-form.mjs';
import { escapar, mostrarPersonagem } from '/personagens.mjs';
import { nomeDaConta, nomeDoApp } from '/nomes-contas.mjs';
import { NOMES_DO_ESFORCO, iconeDoModelo } from '/seletor-modelo.mjs';
import { familiaDoModelo, maiuscula } from '/chat-forma.mjs';
import { pegar, enviar } from '/agente-api.mjs';
import { acaoComEtapas, esperarTela } from '/espera.mjs';
import { mostrarAviso } from '/toast.mjs';

const $ = (id) => document.getElementById(id);
let opcoes;
try { opcoes = await esperarTela(() => pegar('/api/agentes/opcoes')); } catch (e) {
  $('carrega').innerHTML = `<p class="an-erro" role="alert">${e.status === 403 ? tx('Só o dono cria agentes.') : escapar(e.message)}</p>`;
  throw e;
}

// Revy is always the main agent and does not go in; the one already marked (ideias) opens the queue.
const elenco = opcoes.personagens.filter((p) => p !== 'revy').sort((a, b) => (b === 'ideias') - (a === 'ideias')), moldes = moldesDoNovo(opcoes), passos = [...document.querySelectorAll('.an-passo')];
const X = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
const rosto = (p) => `<img class="an-rosto cor-${escapar(p)}" src="/personagens/${escapar(p)}-rosto.png" alt="">`;
const conta = (id) => opcoes.contas.find((c) => c.id === id);

// The AI belongs to the conversation, not the agent: the list and what is marked come from the chat selector for its type.
// The open source agent only runs on Claude, light by default (ops/open-source/config.mjs).
const ehRepositorio = (molde) => molde?.tipo === 'open-source';
const seletor = (molde) => {
  const s = opcoes.seletores[molde?.tipo ?? 'comum'];
  return ehRepositorio(molde) ? { modelos: s.modelos.filter((m) => m.ref === 'claude-code'), padrao: null } : s;
};
const versaoDe = (m) => m?.versaoPadrao ?? m?.versoes?.[0]?.ref ?? null;
function iaPadrao(molde) {
  if (ehRepositorio(molde)) return { modelo: 'claude-code', versao: 'claude-code:sonnet', esforco: 'medium', escolheu: false };
  const { modelos, padrao } = seletor(molde), m = modelos.find((x) => x.ref === padrao?.modelo) ?? modelos.find((x) => x.disponivel);
  return { modelo: m?.ref ?? null, versao: versaoDe(m), esforco: padrao?.esforco ?? m?.padrao ?? null, escolheu: false };
}
const vazio = () => ({ passo: 0, personagem: elenco.includes('ideias') ? 'ideias' : elenco[0], nome: '', texto: '', contas: [], aprende: true, molde: null, repo: '', account: opcoes.openSourceAccounts?.default, ...iaPadrao(null) });

// Going to Connections midway does not lose what was written: the draft returns once, in this tab.
const RASCUNHO = 'revy:agente-novo';
function rascunho() {
  try {
    const r = JSON.parse(sessionStorage.getItem(RASCUNHO)); sessionStorage.removeItem(RASCUNHO);
    if (!r || typeof r.nome !== 'string' || typeof r.texto !== 'string' || !elenco.includes(r.personagem)) return null;
    const molde = moldes.find((m) => m.id === r.molde) ?? null, ia = iaPadrao(molde);
    return { ...vazio(), ...ia, passo: 1, personagem: r.personagem, nome: r.nome, texto: r.texto, molde, aprende: r.aprende !== false, contas: (r.contas ?? []).filter(conta),
      repo: typeof r.repo === 'string' ? r.repo : '',
      ...(r.escolheu && seletor(molde).modelos.some((m) => m.ref === r.modelo && m.disponivel) && { modelo: r.modelo, versao: r.versao, esforco: r.esforco, escolheu: true }) };
  } catch { return null; }
}
let e = rascunho() ?? vazio(), naCena = null, esforcosDe = null;

const modeloAtual = () => seletor(e.molde).modelos.find((m) => m.ref === e.modelo);
const faltam = () => (e.molde ? inicialDoModelo(e.molde, opcoes) : { faltam: [], faltaAlguma: [] });
const radio = (valor, rotulo, dentro, extra = '') => `<button type="button" role="radio" data-v="${escapar(valor)}"${rotulo ? ` aria-label="${escapar(rotulo)}"` : ''}${extra}>${dentro}</button>`;

$('elenco').innerHTML = elenco.map((p) => radio(p, NOMES_DOS_PERSONAGENS[p] ?? p, rosto(p))).join('');
$('moldes-abrir').hidden = !moldes.length;
// The big drawing is already requested when the pointer or focus reaches the face: by click time it is usually ready.
for (const sinal of ['pointerover', 'focusin']) $('elenco').addEventListener(sinal, (ev) => { const p = ev.target.closest('button')?.dataset.v; if (p) new Image().src = `/personagens/${p}.png`; });
$('moldes').innerHTML = moldes.map((m, i) => `<button type="button" class="an-molde" data-m="${i}">${rosto(m.personagem)}${escapar(m.nome)}</button>`).join('');

function marcar(grupo, valor) {
  const botoes = [...$(grupo).children], algum = botoes.some((b) => b.dataset.v === valor);
  botoes.forEach((b, i) => { const sim = b.dataset.v === valor; b.setAttribute('aria-checked', String(sim)); b.tabIndex = sim || (!algum && i === 0) ? 0 : -1; });
}
function semNome(falta) {
  $('falta-nome').hidden = !falta;
  if (falta) $('nome').setAttribute('aria-invalid', 'true'); else $('nome').removeAttribute('aria-invalid');
}
function pintarCena() {
  if (naCena !== e.personagem) {
    $('cena').classList.remove(`cor-${naCena}`); $('cena').classList.add(`cor-${e.personagem}`);
    mostrarPersonagem($('boneco'), e.personagem);
    if (naCena) { $('boneco').classList.remove('pula'); void $('boneco').offsetWidth; $('boneco').classList.add('pula'); }
    naCena = e.personagem;
  }
  $('cena-nome').textContent = e.nome.trim();
  const cabem = e.contas.length > 5 ? 4 : e.contas.length;
  $('marcas').innerHTML = e.contas.slice(0, cabem).map((id) => pastilhaDaConta(conta(id))).join('') + (e.contas.length > cabem ? `<span class="an-resto">+${e.contas.length - cabem}</span>` : '');
}
function pintarIa() {
  const { modelos } = seletor(e.molde), m = modeloAtual();
  $('ias').innerHTML = modelos.map((x) => radio(x.ref, '', `${iconeDoModelo(x.ref, x.nome)}${escapar(x.nome)}`, x.disponivel ? '' : ' aria-disabled="true"')).join('');
  marcar('ias', e.modelo);
  $('versoes').hidden = !m?.versoes;
  $('versoes').innerHTML = (m?.versoes ?? []).map((v) => radio(v.ref, '', escapar(v.nome))).join('');
  marcar('versoes', e.versao);
  // The bars are only redone when the list changes: switching effort animates the color.
  const lista = m?.esforcos ?? [], caixa = $('esforcos');
  if (esforcosDe !== lista.join()) {
    esforcosDe = lista.join();
    caixa.innerHTML = lista.map((x) => radio(x, '', `<i></i>${escapar(x === 'off' ? tx('Nenhum') : maiuscula(NOMES_DO_ESFORCO[x] ?? x))}`)).join('');
    [...caixa.querySelectorAll('i')].forEach((i, n) => i.style.setProperty('height', `${lista.length > 1 ? 16 + (n * 60) / (lista.length - 1) : 76}%`));
  }
  caixa.dataset.ia = m ? familiaDoModelo(m.ref, m.nome) : '';
  marcar('esforcos', e.esforco);
  [...caixa.children].forEach((b, n) => b.classList.toggle('aceso', n <= lista.indexOf(e.esforco)));
}
function semRepo(falta) {
  $('falta-repo').hidden = !falta;
  if (falta) $('repo').setAttribute('aria-invalid', 'true'); else $('repo').removeAttribute('aria-invalid');
}
// The open source agent asks for the repository, and shows no accounts and no learning.
function pintarTipo() {
  const repo = ehRepositorio(e.molde), contas = opcoes.openSourceAccounts?.names ?? [];
  $('campo-repo').hidden = !repo;
  if (repo && $('repo').value !== e.repo) $('repo').value = e.repo;
  $('bloco-contas').hidden = $('aprende').hidden = repo;
  $('passos').querySelector('[data-passo="1"]').textContent = repo ? tx('Raciocínio') : tx('Contas e raciocínio');
  $('campo-conta').hidden = !repo || contas.length < 2;
  $('conta-claude').innerHTML = contas.map((n) => `<option value="${escapar(n)}">${escapar(n)}</option>`).join('');
  $('conta-claude').value = e.account ?? '';
}
function pintar() {
  pintarCena(); pintarIa(); pintarTipo();
  passos.forEach((p, i) => { p.hidden = i !== e.passo; });
  for (const b of $('passos').querySelectorAll('button')) {
    const i = Number(b.dataset.passo);
    b.classList.toggle('feito', i <= e.passo);
    if (i === e.passo) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current');
  }
  marcar('elenco', e.personagem);
  for (const c of ['nome', 'texto']) if ($(c).value !== e[c]) $(c).value = e[c];
  $('escolhidas').innerHTML = e.contas.map((id) => { const c = conta(id), nome = nomeDaConta(c); return `<div class="an-conta" title="${escapar(nome)}">${pastilhaDaConta(c)}<span>${escapar(c.apelido || nome)}</span><button type="button" data-tirar="${escapar(id)}" aria-label="${escapar(tx`Tirar ${nome}`)}">${X}</button></div>`; }).join('')
    + faltam().faltam.map((t) => `<a class="an-conta falta" href="/conexoes" data-conectar>${pastilhaDaConta({ toolkit: t, marca: opcoes.marcas?.[t] })}<span>${escapar(tx`Conectar ${nomeDoTipo(t)}`)}</span></a>`).join('');
  $('contas-abrir').querySelector('span').textContent = $('escolhidas').children.length ? tx('Adicionar') : tx('Adicionar contas');
  $('aprende').setAttribute('aria-checked', String(e.aprende));
  $('voltar').hidden = e.passo === 0;
  const nome = e.nome.trim();
  if (nome) semNome(false);
  $('criar').textContent = e.passo === 0 ? tx('Avançar') : nome ? tx`Criar ${nome}` : tx('Criar agente');
}
const irPara = (passo) => { e.passo = passo; pintar(); scrollTo({ top: 0 }); };

// Option group: click, keyboard arrows and a single Tab stop.
function grupo(id, aoEscolher) {
  const caixa = $(id);
  const escolher = (b) => {
    if (b.getAttribute('aria-disabled') === 'true') { mostrarAviso(seletor(e.molde).modelos.find((m) => m.ref === b.dataset.v)?.aviso ?? '', { ms: 6000 }); return; }
    aoEscolher(b.dataset.v); pintar();
  };
  caixa.addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) { escolher(b); caixa.querySelector('[aria-checked=true]')?.focus({ preventScroll: true }); } });
  caixa.addEventListener('keydown', (ev) => {
    const lado = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[ev.key]; if (!lado) return;
    ev.preventDefault();
    const l = [...caixa.children].filter((b) => b.getAttribute('aria-disabled') !== 'true'); if (!l.length) return;
    const i = l.findIndex((b) => b.getAttribute('aria-checked') === 'true');
    escolher(l[(i + lado + l.length) % l.length]); caixa.querySelector('[aria-checked=true]')?.focus();
  });
}
grupo('elenco', (v) => { e.personagem = v; });
grupo('ias', (v) => {
  if (v === e.modelo) return;
  const m = seletor(e.molde).modelos.find((x) => x.ref === v);
  Object.assign(e, { modelo: v, versao: versaoDe(m), esforco: m.padrao, escolheu: true });
});
grupo('versoes', (v) => { e.versao = v; e.escolheu = true; });
grupo('esforcos', (v) => { e.esforco = v; e.escolheu = true; });

$('passos').addEventListener('click', (ev) => { const b = ev.target.closest('button'); if (b) irPara(Number(b.dataset.passo)); });
$('voltar').addEventListener('click', () => irPara(0));
$('aprende').addEventListener('click', () => { e.aprende = !e.aprende; pintar(); });
$('repo').addEventListener('input', () => { e.repo = $('repo').value; semRepo(false); });
$('conta-claude').addEventListener('change', () => { e.account = $('conta-claude').value; });
for (const c of ['nome', 'texto']) $(c).addEventListener('input', () => { e[c] = $(c).value; pintar(); });

// "Improve with AI": the text returns rewritten in the field itself, with Undo. While waiting, the same button cancels.
let melhorando = null;
function esperarIa(pedido) {
  melhorando = pedido;
  $('texto').readOnly = Boolean(pedido); $('melhorar').classList.toggle('pensando', Boolean(pedido));
  $('melhorar').querySelector('span').textContent = pedido ? tx('Cancelar') : tx('Melhorar com IA');
  $('melhorando').textContent = pedido ? tx('Reescrevendo o seu texto.') : '';
}
function pararIa() { melhorando?.abort(); esperarIa(null); }
$('melhorar').addEventListener('click', async () => {
  if (melhorando) { pararIa(); return; }
  if (!e.texto.trim()) { mostrarAviso(tx('Escreva aqui o que ele vai fazer, do seu jeito.'), { ms: 5000 }); $('texto').focus(); return; }
  const meu = new AbortController(), antes = { texto: e.texto, ia: e.ia };
  esperarIa(meu);
  try {
    const d = await enviar('/api/agentes/melhorar', opcoes.csrf, { nome: e.nome.trim(), faz: primeiraFrase(antes.texto), instrucoes: antes.texto }, meu.signal);
    if (melhorando !== meu) return;
    if (typeof d.instrucoes !== 'string' || !d.instrucoes.trim()) throw new Error(tx('A IA respondeu de um jeito inesperado. Tente de novo.'));
    const texto = d.instrucoes.slice(0, limiteInstrucoes);
    esperarIa(null);
    e = { ...e, texto, ia: { texto, faz: typeof d.faz === 'string' ? d.faz.slice(0, 160).trim() : '' } };
    pintar(); $('texto').scrollTop = 0;
    mostrarAviso(tx('Texto trocado.'), { ms: 8000, acao: { texto: tx('Desfazer'), fazer: () => { e = { ...e, ...antes }; pintar(); $('texto').focus(); } } });
  } catch (falha) {
    if (melhorando !== meu) return;
    esperarIa(null); mostrarAviso(falha.message, { ms: 8000 });
  }
});

function pintarContas() {
  const q = $('buscar').value.trim().toLocaleLowerCase(locale), foco = document.activeElement?.dataset?.c, { faltam: f, faltaAlguma } = faltam(), aviso = avisoDoModelo(f, faltaAlguma);
  const achou = opcoes.contas.filter((c) => nomeDaConta(c).toLocaleLowerCase(locale).includes(q));
  $('buscar').hidden = !opcoes.contas.length;
  $('aviso-contas').hidden = !aviso; $('aviso-contas').textContent = aviso;
  $('contas').innerHTML = achou.map((c) => `<button type="button" class="an-opcao" role="switch" data-c="${escapar(c.id)}" aria-checked="${e.contas.includes(c.id)}">${pastilhaDaConta(c)}<b>${c.apelido ? `${escapar(nomeDoApp(c.toolkit))}<span>${escapar(c.apelido)}</span>` : escapar(nomeDaConta(c))}</b><span class="an-chave"></span></button>`).join('')
    || `<p class="an-nada">${opcoes.contas.length ? tx('Nenhuma conta com esse nome.') : tx('Nenhuma conta conectada ainda.')}</p>`;
  if (foco) [...$('contas').children].find((b) => b.dataset.c === foco)?.focus({ preventScroll: true });
}
$('contas-abrir').addEventListener('click', () => { $('buscar').value = ''; pintarContas(); $('dlg-contas').showModal(); });
$('buscar').addEventListener('input', pintarContas);
$('contas').addEventListener('click', (ev) => {
  const id = ev.target.closest('button')?.dataset.c; if (!id) return;
  e.contas = e.contas.includes(id) ? e.contas.filter((x) => x !== id) : [...e.contas, id];
  pintar(); pintarContas();
});
$('escolhidas').addEventListener('click', (ev) => {
  const id = ev.target.closest('button')?.dataset.tirar; if (!id) return;
  e.contas = e.contas.filter((x) => x !== id); pintar(); $('contas-abrir').focus();
});
document.addEventListener('click', (ev) => {
  if (!ev.target.closest('#conectar, [data-conectar]')) return;
  try { sessionStorage.setItem(RASCUNHO, JSON.stringify({ ...e, molde: e.molde?.id })); } catch { /* no storage: only loses the draft */ }
});

$('moldes-abrir').addEventListener('click', () => $('dlg-moldes').showModal());
$('moldes').addEventListener('click', (ev) => {
  const m = moldes[ev.target.closest('button')?.dataset.m]; if (!m) return;
  pararIa();
  const antes = e, escreveu = e.nome.trim() !== (e.molde?.nome ?? '') || e.texto.trim() !== (e.molde ? textoDoMolde(e.molde).trim() : '');
  e = { ...e, ...iaPadrao(m), molde: m, personagem: m.personagem, nome: m.nome, texto: textoDoMolde(m), aprende: m.aprende, contas: inicialDoModelo(m, opcoes).inicial.contas };
  $('dlg-moldes').close(); pintar(); $('nome').focus();
  // What the person wrote does not vanish silently.
  if (escreveu) mostrarAviso(tx('Modelo aplicado.'), { ms: 8000, acao: { texto: tx('Desfazer'), fazer: () => { e = { ...antes, passo: e.passo }; pintar(); $('nome').focus(); } } });
});
for (const d of document.querySelectorAll('.an-dlg')) {
  // Clicking outside closes, but only if it started and ended outside (dragging text from inside out does not count).
  let desceuFora = false;
  d.addEventListener('pointerdown', (ev) => { desceuFora = ev.target === d; });
  d.addEventListener('click', (ev) => { if ((ev.target === d && desceuFora) || ev.target.closest('[data-fechar]')) d.close(); });
}

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  if ($('tudo').disabled) return;
  $('erro').hidden = true;
  const repoRuim = ehRepositorio(e.molde) && !REPOSITORIO.test(e.repo.trim());
  if (e.passo === 0) { if (repoRuim) { semRepo(true); $('repo').focus(); return; } irPara(1); return; }
  if (!e.nome.trim()) { irPara(0); semNome(true); $('nome').focus(); return; }
  if (repoRuim) { irPara(0); semRepo(true); $('repo').focus(); return; }
  pararIa();
  const corpo = { dados: dadosDoNovo(e), ...(e.molde && !e.molde.tipo && { modelo: e.molde.id }), ...(e.escolheu && { escolha: { modelo: e.versao ?? e.modelo, ...(e.esforco && { esforco: e.esforco }) } }) };
  $('tudo').disabled = true; $('pe').hidden = true;
  try {
    const { id } = await acaoComEtapas($('espera'), (pedido) => enviar('/api/agentes/criar', opcoes.csrf, { ...corpo, pedido }), { primeira: tx('Guardando o agente…'), manter: true });
    // The open source agent has no chat to start: what is left to do is on Configure.
    location.assign(`${ehRepositorio(e.molde) ? '/agente?id=' : '/conversa?agente='}${encodeURIComponent(id)}`);
  } catch (falha) {
    $('tudo').disabled = false; $('pe').hidden = false;
    $('erro').textContent = falha.message; $('erro').hidden = false; $('criar').focus({ preventScroll: true });
  }
});

$('lados').hidden = false;
pintar();
