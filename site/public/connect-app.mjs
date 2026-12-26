// Search and connect a new application to the office, without leaving the screen. Used in People and the Connections tab.
//
// The catalog returns one app per search, and the first may take half a minute: the wait has its own face.
// Composio login happens in a new tab; on focus return, accounts update and `aoLigar` warns
// the screen. MCP OAuth login ends in the other tab (the server return falls on Connections).
//
//   criarLigarApp({ api, aoLigar, embutido, aoFechar })   api(route, body) -> json or throws Error with the sentence for the person
//
// `embutido`: without own search field (the using screen already has search and catalog, and shows the component in a dialog).
// "Search another" and "Connect another" become "Back to apps" and "Done" and call `aoFechar`.
import { ocupar } from './waiting.mjs';
import { tx } from './language.mjs';
const SUGESTOES = [tx('Notion'), tx('Slack'), tx('Trello'), 'HubSpot'];

function el(tag, classe, texto) { const e = document.createElement(tag); if (classe) e.className = classe; if (texto != null) e.textContent = texto; return e; }
function botao(classe, texto) { const b = el('button', classe, texto); b.type = 'button'; return b; }
function marca(nome, url) {
  const chip = el('span', 'ligar-marca');
  if (url) { const i = el('img'); i.src = url; i.alt = ''; i.onerror = () => { i.remove(); chip.textContent = nome[0].toUpperCase(); }; chip.append(i); }
  else chip.textContent = nome[0].toUpperCase();
  return chip;
}
const LUPA = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg>';

export function criarLigarApp({ api, aoLigar = () => {}, embutido = false, aoFechar = () => {} }) {
  const OUTRO = embutido ? tx('Voltar aos apps') : tx('Buscar outro'), LIGAR_OUTRO = embutido ? tx('Concluir') : tx('Ligar outro');
  const raiz = el('div', 'ligar');
  const form = el('form', 'ligar-busca'); form.setAttribute('role', 'search');
  form.innerHTML = LUPA;
  const campo = el('input'); campo.type = 'search'; campo.placeholder = tx('Buscar app'); campo.setAttribute('aria-label', tx('Buscar app para ligar ao escritório'));
  campo.autocomplete = 'off'; campo.spellcheck = false; campo.maxLength = 40;
  const buscar = el('button', 'ligar-ir', tx('Buscar')); buscar.type = 'submit';
  form.append(campo, buscar);
  const atalhos = el('div', 'ligar-atalhos');
  atalhos.append(el('span', null, tx('Por exemplo')));
  for (const nome of SUGESTOES) { const b = botao('ligar-atalho', nome); b.addEventListener('click', () => { campo.value = nome; procurar(); }); atalhos.append(b); }
  const palco = el('div', 'ligar-palco'), msg = el('p', 'ligar-msg'); msg.setAttribute('role', 'status');
  if (embutido) raiz.append(palco, msg); else raiz.append(form, atalhos, palco, msg);

  let esperando = null; // Composio app whose login is open in another tab
  const dizer = (texto, erro = false) => { msg.textContent = texto ?? ''; msg.classList.toggle('erro', erro); };
  const mostrar = (...filhos) => { palco.replaceChildren(...filhos); atalhos.hidden = filhos.length > 0; };
  const limpar = () => { esperando = null; mostrar(); dizer(''); campo.value = ''; if (embutido) aoFechar(); else campo.focus(); };
  const seguro = (b, fn, frase = tx('Conectando…')) => () => {
    dizer('');
    return ocupar(b, frase, async () => { try { await fn(); } catch (e) { dizer(e.message || tx('Não foi possível concluir.'), true); } });
  };

  async function procurar() {
    const nome = campo.value.trim();
    if (nome.length < 2) { dizer(tx('Digite pelo menos duas letras do nome do app.'), true); campo.focus(); return; }
    form.classList.add('buscando'); campo.disabled = buscar.disabled = true; buscar.textContent = tx('Buscando…'); dizer(''); mostrar(...(embutido ? [el('p', 'ligar-procurando', tx`Procurando “${nome}” no catálogo completo…`)] : [])); atalhos.hidden = true;
    const lento = setTimeout(() => dizer(tx('Procurando no catálogo oficial de apps. A primeira busca pode levar meio minuto.')), 3000);
    try {
      const r = await api('/api/fontes/buscar', { nome });
      clearTimeout(lento); dizer('');
      r.achado ? cartao(r) : naoAchou(nome, r.mensagem);
    } catch (e) { clearTimeout(lento); mostrar(); dizer(e.message || tx('A busca falhou. Tente de novo.'), true); }
    form.classList.remove('buscando'); campo.disabled = buscar.disabled = false; buscar.textContent = tx('Buscar');
  }
  form.addEventListener('submit', (e) => { e.preventDefault(); procurar(); });
  campo.addEventListener('keydown', (e) => { if (e.key === 'Escape' && (campo.value || palco.children.length)) { e.preventDefault(); limpar(); } });

  // Opens the tab before waiting for the server: after await the browser blocks the new window. Without `opener`: the login site is outside
  // and cannot swap the dashboard page for another.
  async function entrar(r, corpo) {
    const aba = window.open('', '_blank');
    if (aba) aba.opener = null;
    try {
      const x = await api('/api/fontes/entrar', corpo);
      if (x.pedeToken) { aba?.close(); return token(r); }
      if (x.conectado) { aba?.close(); return confirmar(r); }
      if (aba) aba.location = x.url; else location.href = x.url;
      aguardando(r);
    } catch (e) { aba?.close(); throw e; }
  }

  // An app Composio only connects with the person's own developer app: says before the click what is missing and where it is done.
  // Who already registered theirs on their dashboard enters via "Try anyway".
  function semLogin(r) {
    const c = el('div', 'ligar-cartao'), guia = el('a', 'primary-button ligar-guia', tx('Ver como na Composio')), tentar = botao('text-button', tx('Tentar mesmo assim'));
    guia.href = `https://docs.composio.dev/toolkits/${encodeURIComponent(r.id)}`; guia.target = '_blank'; guia.rel = 'noopener noreferrer';
    tentar.addEventListener('click', seguro(tentar, () => entrar(r, pedido(r))));
    const acoes = el('div', 'ligar-acoes'); acoes.append(guia, tentar);
    c.append(marca(r.nome, r.marca), el('p', 'ligar-falta', tx`${r.nome} só conecta com um app de desenvolvedor seu, criado no site dele e cadastrado no painel da Composio.`), acoes);
    mostrar(c); guia.focus();
  }
  const pedido = (r) => ({ id: r.id, ...(r.catalogo && { catalogo: true }) });

  function cartao(r) {
    if (r.semLogin) return semLogin(r);
    const c = el('div', 'ligar-cartao'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, r.nome), el('span', `ligar-selo${r.selo === 'oficial' ? ' oficial' : ''}`, r.selo === 'oficial' ? tx('Servidor oficial do app') : tx('Pela Composio')));
    const ir = botao('primary-button ligar-entrar', tx`Entrar com ${r.nome}`), outro = botao('text-button', OUTRO);
    ir.addEventListener('click', seguro(ir, () => entrar(r, pedido(r))));
    outro.addEventListener('click', limpar);
    const acoes = el('div', 'ligar-acoes'); acoes.append(ir, outro);
    c.append(marca(r.nome, r.marca), txt, acoes, el('p', 'ligar-nota', tx('Você entra com a conta do escritório numa aba nova. O agente só usa o que você liberar para cada pessoa.')));
    mostrar(c); ir.focus();
  }

  function naoAchou(nome, mensagem) {
    const c = el('div', 'ligar-cartao vazio');
    c.append(el('strong', null, tx`"${nome}" não está no catálogo`), el('p', 'ligar-nota', mensagem || tx('Ainda não dá para conectar este app pelo painel.')));
    const det = el('details', 'ligar-manual'), sum = el('summary', null, tx('Tenho o endereço do servidor MCP do app'));
    det.append(sum, formManual()); c.append(det);
    const outro = botao('text-button', OUTRO); outro.addEventListener('click', limpar); c.append(outro);
    mostrar(c);
  }

  // Address of an MCP server (app not in the catalog): login follows the same path as a found app.
  function formManual() {
    const f = el('form', 'ligar-linha'), url = el('input'); url.type = 'url'; url.placeholder = 'https://…/mcp'; url.setAttribute('aria-label', tx('Endereço do servidor MCP')); url.required = true;
    const ir = botao('primary-button', tx('Entrar')); ir.type = 'submit'; f.append(url, ir);
    f.addEventListener('submit', (e) => { e.preventDefault(); seguro(ir, async () => {
      let id = '';
      try { const partes = new URL(url.value).hostname.split('.').filter((x) => !['www', 'mcp', 'api'].includes(x)); id = (partes.at(-2) || partes[0] || '').replace(/[^a-z0-9]/g, '_'); } catch { /* stays empty */ }
      if (!id) throw new Error(tx('Endereço inválido. Ele começa com https://'));
      const r = { id, nome: id.replace(/^./, (l) => l.toUpperCase()), tipo: 'mcp' };
      await entrar(r, { id, nome: r.nome, url: url.value.trim() });
    })(); });
    return f;
  }

  function aguardando(r) {
    const c = el('div', 'ligar-cartao espera'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, tx`Entre no ${r.nome} na aba que abriu`), el('span', 'ligar-nota', r.tipo === 'composio'
      ? tx('Quando voltar para cá, ele aparece na lista para você escolher o acesso.')
      : tx('O resto acontece naquela aba. Depois, recarregue esta página para ver o app na lista.')));
    const sair = botao('text-button', tx('Cancelar')); sair.addEventListener('click', limpar);
    c.append(marca(r.nome, r.marca), txt, sair);
    if (r.tipo === 'composio') esperando = r;
    mostrar(c);
  }
  addEventListener('focus', async () => {
    const r = esperando; if (!r) return;
    esperando = null; dizer(tx('Conferindo o login…'));
    try { await api('/api/composio/atualizar', { toolkit: r.id }); await aoLigar(r.id); pronto(r); } catch (e) { dizer(e.message || tx('Não consegui conferir o login.'), true); esperando = r; }
  });

  function pronto(r) {
    const c = el('div', 'ligar-cartao ok'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, tx`${r.nome} ligado ao escritório`), el('span', 'ligar-nota', tx('Ele já está na lista. Escolha o acesso de cada pessoa.')));
    const outro = botao('text-button', LIGAR_OUTRO); outro.addEventListener('click', limpar);
    c.append(marca(r.nome, r.marca), txt, outro); mostrar(c); dizer('');
  }

  function token(r) {
    const c = el('div', 'ligar-cartao'), f = el('form', 'ligar-linha'), t = el('input');
    t.type = 'password'; t.placeholder = tx('Cole o token do app'); t.setAttribute('aria-label', tx`Token do ${r.nome}`); t.required = true; t.autocomplete = 'off';
    const ir = botao('primary-button', tx('Conectar')); ir.type = 'submit'; f.append(t, ir);
    f.addEventListener('submit', (e) => { e.preventDefault(); seguro(ir, async () => { await api('/api/fontes/token', { id: r.id, token: t.value }); t.value = ''; await confirmar(r); })(); });
    c.append(marca(r.nome, r.marca), el('strong', null, tx`${r.nome} não tem login automático`), el('p', 'ligar-nota', tx('Gere um token nas configurações do app e cole aqui.')), f);
    mostrar(c); t.focus();
  }

  async function confirmar(r) {
    dizer(tx('Lendo o que o app permite fazer…'));
    const f = await api('/api/fontes/ferramentas', { id: r.id }); dizer('');
    const n = f.ferramentas.length, c = el('div', 'ligar-cartao'), txt = el('div', 'ligar-txt');
    txt.append(el('strong', null, tx`${f.nome || r.nome} conectado`), el('span', 'ligar-nota', n ? tx`${n} ${n === 1 ? tx('coisa que o agente pode ler') : tx('coisas que o agente pode ler')}. Ele nunca altera nada por aqui.` : tx('Este app não tem nada que o agente possa ler.')));
    const lista = el('ul', 'ligar-perms');
    for (const p of f.ferramentas.slice(0, 8)) lista.append(el('li', null, p.titulo));
    if (n > 8) lista.append(el('li', 'mais', tx`e mais ${n - 8}`));
    const ok = botao('primary-button', tx('Confirmar')), nao = botao('text-button', tx('Cancelar')), acoes = el('div', 'ligar-acoes');
    ok.hidden = !n; acoes.append(ok, nao);
    ok.addEventListener('click', seguro(ok, async () => { await api('/api/fontes/confirmar', { id: r.id }); await aoLigar(r.id); pronto({ ...r, marca: f.marca ?? r.marca }); }));
    nao.addEventListener('click', seguro(nao, async () => { await api('/api/fontes/descartar', { id: r.id }); limpar(); }, tx('Cancelando…')));
    c.append(marca(f.nome || r.nome, f.marca ?? r.marca), txt, ...(n ? [lista] : []), acoes);
    mostrar(c); (n ? ok : nao).focus();
  }

  // Screen catalog: "Connect" goes straight to login, without search by name. Called on click (the new tab opens before await).
  raiz.ligar = (app) => {
    const r = { id: app.id, nome: app.nome, marca: app.marca, tipo: 'composio', catalogo: true, semLogin: app.semLogin === true };
    esperando = null; dizer(''); mostrar();
    if (r.semLogin) return semLogin(r);
    aguardando(r);
    // Failed: the app card, with "Sign in with" to try again, and the error below.
    entrar(r, pedido(r)).catch((e) => { cartao({ ...r, selo: tx('via Composio') }); dizer(e.message || tx('Não foi possível abrir o login.'), true); });
  };
  // "Add custom": the address of your own MCP server.
  raiz.manual = () => {
    esperando = null; dizer('');
    const c = el('div', 'ligar-cartao vazio'), f = formManual(), voltar = botao('text-button', OUTRO);
    voltar.addEventListener('click', limpar);
    c.append(el('strong', null, tx('App pelo endereço do servidor MCP')), el('p', 'ligar-nota', tx('Para um app que não está na lista. Cole o endereço que o app informa; o login acontece numa aba nova.')), f, voltar);
    mostrar(c); f.querySelector('input').focus();
  };
  // Another part of the screen may send a name to search (the list filter, when it finds nothing).
  raiz.procurar = (nome) => { campo.value = nome; raiz.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); procurar(); };
  raiz.focar = () => campo.focus();
  // Return from MCP OAuth login (/mapa?fonte=<id> or /mapa?fonte_erro=1): checks permissions or warns.
  raiz.retornar = (id) => { if (id) confirmar({ id, nome: id }).catch((e) => dizer(e.message, true)); else dizer(tx('O login não foi concluído. Tente de novo.'), true); };
  return raiz;
}
