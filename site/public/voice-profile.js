// The "Voice conversation" line of Settings, General (owner only, only with voice module on): name, conversation mode and call settings.
// Shows a summary line and, in Edit, the form in a popup: essentials in view, rest in More options; Save writes and applies from the next call.
// Lists (modes, voices, times) come from the server: the screen does not repeat what the engine already decides.

import { tx } from './language.mjs';
const el = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; };
const nomeDe = (lista, id) => lista.find((x) => (x.id ?? x) === id)?.nome ?? id;
// Option names and descriptions come from the server in Portuguese: the screen translates them.
const traduzir = (lista) => lista.map((x) => (typeof x === 'string' ? x : { ...x, nome: tx(x.nome), ...(x.descricao && { descricao: tx(x.descricao) }) }));

export const resumoDaVoz = (a, opcoes) => [a.nome || tx('Sem nome'), String(nomeDe(opcoes.modos, a.modo)).toLocaleLowerCase(), `${tx('voz')} ${a.voz}`].join(', ');

// A form line: name on left and control on right.
function linhaDe(rotulo, controle, id) {
  const caixa = el('div', 'voz-linha'), r = el(id ? 'label' : 'span', null, rotulo);
  if (id) r.htmlFor = id;
  caixa.append(r, controle); return caixa;
}
// The side-by-side buttons of a choice: radio (one) or checkboxes (several). The server description becomes the button tip.
function lado(rotulo, nome, itens, marcado, tipo = 'radio') {
  const grupo = el('div', `voz-lado ${tipo}`); grupo.setAttribute('role', tipo === 'radio' ? 'radiogroup' : 'group'); grupo.setAttribute('aria-label', rotulo);
  for (const i of itens) {
    const l = el('label'), c = el('input'); c.type = tipo; c.name = nome; c.value = i.id; c.checked = marcado(i.id);
    if (i.descricao) l.title = i.descricao;
    l.append(c, el('span', null, i.nome)); grupo.append(l);
  }
  return linhaDe(rotulo, grupo);
}

// `ctx`: { dados: { ajustes, opcoes, falta }, pedir(route, body), antes: node before which the section enters, avisar(text): the notice (toast)
// of success }. The `voz-msg` line, in popup, is for errors. Without the Gemini key the line only says what voice needs.
export function montarVoz({ dados, pedir, antes, avisar = () => {} }) {
  let { ajustes } = dados; const opcoes = Object.fromEntries(Object.entries(dados.opcoes).map(([k, lista]) => [k, traduzir(lista)]));
  const secao = el('div', 'bloco'); secao.id = 'voz-bloco';
  const linha = el('div', 'linha');
  const titulo = el('div', 'linha-texto'); const h = el('h3', null, tx('Conversa por voz')); h.id = 'voz-perfil-titulo';
  const resumo = el('p', 'estado'); resumo.id = 'voz-resumo'; titulo.append(h, resumo);
  const abrir = el('button', null, tx('Editar')); abrir.type = 'button'; abrir.id = 'voz-editar'; abrir.setAttribute('aria-haspopup', 'dialog'); abrir.setAttribute('aria-describedby', 'voz-perfil-titulo');
  linha.innerHTML = '<svg class="linha-ic" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>';
  if (dados.falta?.includes('GEMINI_API_KEY')) {
    resumo.textContent = tx('Para usar, ponha uma chave do Gemini no .env do servidor (GEMINI_API_KEY) e reinicie o gateway e o painel.');
    linha.append(titulo); secao.append(linha); antes.before(secao);
    return secao;
  }
  linha.append(titulo, abrir);
  const form = el('form', 'voz-form'); form.id = 'voz-form';
  const janela = el('dialog', 'voz-janela'); janela.id = 'voz-janela'; janela.setAttribute('aria-labelledby', 'voz-janela-titulo');
  const msg = el('p', 'msg'); msg.id = 'voz-msg'; msg.setAttribute('role', 'status');
  const cab = el('header'); cab.innerHTML = linha.firstElementChild.outerHTML; const tj = el('h2', null, tx('Conversa por voz')); tj.id = 'voz-janela-titulo'; cab.append(tj);
  janela.append(cab, form); secao.append(linha, janela);
  const dizer = (texto, erro) => { msg.textContent = texto; msg.classList.toggle('erro', !!erro); };

  function pintarResumo() { resumo.textContent = resumoDaVoz(ajustes, opcoes); }

  function montarForm() {
    form.replaceChildren();
    const inome = el('input'); inome.id = 'v-nome'; inome.maxLength = 30; inome.autocomplete = 'off'; inome.value = ajustes.nome; inome.placeholder = tx('Sem nome');
    const voz = el('select'); voz.id = 'v-voz';
    for (const v of opcoes.vozes) { const o = el('option', null, v); o.value = v; o.selected = v === ajustes.voz; voz.append(o); }
    const igual = (campo) => (id) => id === ajustes[campo];
    const mais = el('details', 'voz-mais'); mais.append(el('summary', null, tx('Mais opções')),
      lado(tx('Espera você'), 'v-pac', opcoes.paciencias, igual('paciencia')),
      lado(tx('Capta barulho'), 'v-sen', opcoes.sensibilidades, igual('sensibilidade')),
      lado(tx('Sabe de'), 'v-camada', [{ id: 'agenda', nome: tx('Agenda') }, { id: 'email', nome: tx('E-mail') }, { id: 'projetos', nome: tx('Projetos') }], (id) => ajustes.camadas[id] !== false, 'checkbox'));
    const salvar = el('button', 'primary-button', tx('Salvar')); salvar.type = 'submit';
    const cancelar = el('button', 'text-button', tx('Cancelar')); cancelar.type = 'button'; cancelar.id = 'voz-cancelar';
    const botoes = el('div', 'botoes'); botoes.append(salvar, cancelar);
    form.append(linhaDe(tx('Nome'), inome, 'v-nome'), linhaDe(tx('Voz'), voz, 'v-voz'), lado(tx('Modo'), 'v-modo', opcoes.modos, igual('modo')),
      lado(tx('Respostas'), 'v-res', opcoes.respostas, igual('respostas')), mais, msg, botoes);
    cancelar.addEventListener('click', () => janela.close());
    const de = (n) => form.querySelector(`input[name="${n}"]:checked`)?.value;
    form.onsubmit = async (e) => {
      e.preventDefault(); dizer(''); salvar.disabled = true;
      try {
        const r = await pedir('/api/perfil/voz', {
          nome: inome.value.trim(), modo: de('v-modo'), voz: voz.value, paciencia: de('v-pac'), sensibilidade: de('v-sen'), respostas: de('v-res'),
          camadas: Object.fromEntries([...form.querySelectorAll('input[name="v-camada"]')].map((c) => [c.value, c.checked])),
        });
        ajustes = r.ajustes; pintarResumo(); janela.close(); avisar(tx('Salvo. Vale a partir da próxima chamada.'));
      } catch (err) { dizer(err.message, true); } finally { salvar.disabled = false; }
    };
  }

  // Esc and outside click close, like Cancel. The <dialog> returns focus to Edit.
  abrir.addEventListener('click', () => { dizer(''); montarForm(); janela.showModal(); form.querySelector('#v-nome').focus(); });
  let apertouFora = false;
  janela.addEventListener('pointerdown', (e) => { apertouFora = e.target === janela; });
  janela.addEventListener('click', (e) => { if (e.target === janela && apertouFora) janela.close(); });
  pintarResumo();
  antes.before(secao);
  return secao;
}
