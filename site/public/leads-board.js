// Prospecting agent lead board: the Today strip, cards in 5 columns, a lead's conversation with Take over and Hand back,
// and Search. Rereads every 10 s with the tab in view. Shop name, city and message are outside text: always enter by
// textContent, never innerHTML.
const PERIODO = 10_000;
const CANAL = { whatsapp: 'WhatsApp', instagram: 'Instagram' };
const VAZIO = { fila: 'Ninguém na fila.', abordado: 'Ninguém esperando resposta.', interessado: 'Nenhuma conversa aberta.', cliente: 'Nenhum cliente ainda.', perdido: 'Nenhum perdido.' };

const $ = (id) => document.getElementById(id);
const el = (tag, classe, texto) => { const e = document.createElement(tag); if (classe) e.className = classe; if (texto !== undefined) e.textContent = texto; return e; };
const agente = new URLSearchParams(location.search).get('agente') || '';
const rota = (acao) => `/api/prospeccao/${encodeURIComponent(agente)}/${acao}`;
const estreita = matchMedia('(max-width:900px)');

// `quando` in ISO → "2 h ago". The <time> keeps the date, and reread only swaps the text.
function desde(quando) {
  const t = Date.parse(quando ?? '');
  if (!Number.isFinite(t)) return '';
  const m = Math.max(0, Math.round((Date.now() - t) / 60000));
  return m < 1 ? 'agora' : m < 60 ? `há ${m} min` : m < 1440 ? `há ${Math.round(m / 60)} h` : `há ${Math.round(m / 1440)} d`;
}
const tempo = (quando) => { const e = el('time', '', desde(quando)); e.dateTime = quando; return e; };
const dataHora = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });

let csrf = '';
async function pedir(url, corpo) {
  let r;
  try {
    r = await fetch(url, corpo === undefined ? { cache: 'no-store' }
      : { method: 'POST', headers: { 'content-type': 'application/json', 'x-painel-csrf': csrf }, body: JSON.stringify(corpo) });
  } catch { throw new Error('O painel não respondeu.'); }
  const dados = await r.json().catch(() => null);
  if (!r.ok || !dados) throw new Error(dados?.erro || 'O painel não respondeu.');
  if (dados.csrf) csrf = dados.csrf;
  return dados;
}
// What arrives after the person closes the conversation or window goes to the board. Without lines, vanishes.
function avisar(...linhas) { $('recado-texto').replaceChildren(...linhas.map((l) => el('p', '', l))); $('recado').hidden = !linhas.length; }
// A disabled button loses focus to the page; only returns if the person did not go elsewhere.
const devolverFoco = (botao) => { if ([document.body, botao.closest('dialog')].includes(document.activeElement)) botao.focus(); };
const mostrarFalha = (id, texto) => { $(id).textContent = texto ?? ''; $(id).hidden = !texto; };

// ---------- cards ----------
let quadro = null; // the last good read of this filter; null = nothing to show
let nichos = []; // the filter's ones, paused too; do not depend on it: stay when the board leaves
let soEsperando = false; // "Waiting for you" filter: only in the browser
let desenhado = ''; // what is on screen, so an equal reread changes nothing
const abertos = new Map(); // column → how many cards beyond the batch
const lote = () => (estreita.matches ? 5 : 8);
const nomeDe = (l) => l.nomeExibicao || l.nome;
const nomeDoNicho = (slug) => nichos.find((n) => n.slug === slug)?.nome;

function marcasDe(l, semRepetir = '') {
  const m = el('span', 'marcas');
  if (l.marcas.aguardandoVoce && semRepetir !== 'Esperando você') m.append(el('span', 'atencao', 'Esperando você'));
  if (l.marcas.assumida && semRepetir !== 'Você assumiu') m.append(el('span', '', 'assumida'));
  if (l.marcas.previa) m.append(el('span', '', 'prévia'));
  if (l.marcas.telefoneRepetido) m.append(el('span', '', 'telefone repetido'));
  return m;
}
function cartao(l) {
  const b = el('button', 'card'); b.type = 'button'; b.dataset.id = String(l.id); b.setAttribute('aria-haspopup', 'dialog');
  const meta = el('span', 'meta');
  meta.append(el('span', 'etiqueta', l.estadoFino || l.rotulo));
  if (l.ultimoContato) meta.append(tempo(l.ultimoContato));
  b.append(el('span', 'nome', nomeDe(l)), el('span', 'onde', [l.cidade, CANAL[l.canal]].filter(Boolean).join(' · ')), marcasDe(l, l.estadoFino), meta);
  b.addEventListener('click', () => abrirLead(l));
  return b;
}
// Queue stays in send order; in the others, first who waits for the person and then the most recent contact.
const porUrgencia = (a, b) => b.marcas.aguardandoVoce - a.marcas.aguardandoVoce || String(b.ultimoContato ?? '').localeCompare(String(a.ultimoContato ?? ''));

function desenhar() {
  const esperam = quadro ? quadro.leads.filter((l) => l.esperando) : [];
  $('filtro-espera-n').textContent = String(esperam.length);
  $('filtro-espera').setAttribute('aria-pressed', String(soEsperando));
  const lotavel = soEsperando ? esperam.filter((l) => l.etapa !== 'perdido') : [];
  $('devolver-lote').hidden = !lotavel.length;
  if (lotavel.length && !pedindoLote) $('devolver-lote').textContent = `Devolver ${lotavel.length} ao agente`;
  const agora = JSON.stringify([quadro, [...abertos], lote(), soEsperando]);
  if (agora === desenhado) { for (const t of document.querySelectorAll('#colunas time')) t.textContent = desde(t.dateTime); return; }
  desenhado = agora;
  const alvo = $('colunas'), { id, mais } = alvo.contains(document.activeElement) ? document.activeElement.dataset : {};
  alvo.replaceChildren();
  const vazio = quadro?.leads.length === 0;
  $('quadro-vazio').hidden = !vazio;
  if (vazio) $('quadro-vazio').textContent = $('filtro-nicho').value || $('filtro-canal').value ? 'Nenhuma loja com esse filtro.' : 'Nenhuma loja ainda. Use o botão Buscar para achar as primeiras.';
  if (!quadro) return;
  for (const col of quadro.colunas) {
    const daqui = quadro.leads.filter((l) => l.coluna === col.id && (!soEsperando || l.esperando));
    if (col.id !== 'fila') daqui.sort(porUrgencia);
    const sec = el('section', 'coluna'); sec.dataset.coluna = col.id; sec.setAttribute('aria-label', col.nome);
    const h = el('h2'); h.append(el('span', '', col.nome), el('span', 'n', String(daqui.length)));
    sec.append(h);
    if (!daqui.length && !vazio) sec.append(el('p', 'vazio', VAZIO[col.id] ?? 'Ninguém aqui.'));
    const ate = lote() + (abertos.get(col.id) ?? 0);
    for (const l of daqui.slice(0, ate)) sec.append(cartao(l));
    if (daqui.length > ate) {
      const b = el('button', 'ver-mais', `Ver mais ${Math.min(30, daqui.length - ate)}`); b.type = 'button'; b.dataset.mais = col.id;
      b.addEventListener('click', () => { abertos.set(col.id, (abertos.get(col.id) ?? 0) + 30); desenhar(); });
      sec.append(b);
    }
    alvo.append(sec);
  }
  if (id) focarCard(id);
  else if (mais) (alvo.querySelector(`[data-mais="${mais}"]`) ?? alvo.querySelector(`[data-coluna="${mais}"] .card:last-of-type`))?.focus({ preventScroll: true });
}
const focarCard = (id) => $('colunas').querySelector(`[data-id="${id}"]`)?.focus({ preventScroll: true });

// Swaps options without losing the choice, if it still exists.
function opcoes(select, lista) {
  const antes = select.value;
  select.replaceChildren(...lista.map((n) => { const o = el('option', '', n.nome); o.value = n.slug; return o; }));
  if ([...select.options].some((o) => o.value === antes)) select.value = antes;
}
function trocarNichos(novos) {
  if (JSON.stringify(novos) === JSON.stringify(nichos)) return;
  nichos = novos;
  opcoes($('filtro-nicho'), [{ slug: '', nome: 'Todos os nichos' }, ...nichos]);
}

// ---------- Today and last search ----------
function desenharHoje(h) {
  const item = (nome, valor, n, classe = '') => { const d = el('div', n ? classe : 'zero'); d.append(el('dt', '', nome), el('dd', '', valor)); return d; };
  const retomar = h.devidos.lembrete + h.devidos.followUp;
  $('hoje').replaceChildren(
    item('Enviadas hoje', `${h.enviadasHoje} de ${h.teto}`, h.enviadasHoje),
    item('Na fila de envio', String(h.filaDeEnvio), h.filaDeEnvio),
    item('Para retomar', String(retomar), retomar),
    item('Respostas esperando', String(h.respostasEsperando), h.respostasEsperando),
    item('Aguardando você', String(h.aguardandoVoce), h.aguardandoVoce, 'atencao'));
}

// The stored error is technical (may have path and command): the screen says only what the person can do.
function porQueFalhou(erro) {
  if (/Docker/.test(erro ?? '')) return 'Falta preparar o servidor para buscar no Maps.';
  if (/passou de 20 min/.test(erro ?? '')) return 'O Maps demorou demais. Tente uma cidade por vez.';
  return 'Tente de novo.';
}
function fraseDaBusca(b) {
  const nicho = nomeDoNicho(b.nicho), cidades = b.cidades ?? [];
  const onde = cidades.length === 1 ? ` em ${cidades[0].nome}` : cidades.length ? ` em ${cidades.length} cidades` : '';
  const n = b.contagens?.entraram ?? 0;
  const novas = n === 0 ? 'sem loja nova' : n === 1 ? 'com 1 loja nova na fila' : `com ${n} lojas novas na fila`;
  const como = {
    'na-fila': 'Esperando a vez.', rodando: 'Buscando agora.',
    pronta: `Terminou ${desde(b.fim)}, ${novas}.${b.erro ? ' Parte das cidades não respondeu.' : ''}`,
    falhou: `Não deu certo. ${porQueFalhou(b.erro)}`, interrompida: 'Parou no meio. Busque de novo.',
  }[b.estado] ?? '';
  return `Última busca: ${nicho ?? 'lojas'}${onde}. ${como}`;
}
function trocarTexto(alvo, texto) { if (alvo.textContent !== texto) alvo.textContent = texto; }

// ---------- reading ----------
let volta = 0; // only the newest read draws: a filter swapped midway does not get the old filter's response
async function ler() {
  if (!agente) return;
  const minha = ++volta;
  const filtro = new URLSearchParams({ nicho: $('filtro-nicho').value, canal: $('filtro-canal').value });
  const [l, h, b, c] = await Promise.allSettled([pedir(rota(`leads?${filtro}`)), pedir(rota('hoje')), pedir(rota('buscas')), pedir(rota('controle'))]);
  if (minha !== volta) return;
  if (l.status === 'fulfilled') {
    const { csrf: _, ...lido } = l.value;
    quadro = lido;
    trocarNichos(lido.nichos);
    // In this delivery there is only one channel: without a lead of another and no chosen filter, the channel filter does not appear.
    $('filtro-canal').parentElement.hidden = !$('filtro-canal').value && new Set((lido.leads ?? []).map((x) => x.canal)).size < 2;
    $('filtros').hidden = false; $('abrir-busca').hidden = false; $('quadro-erro').hidden = true;
  } else falhou(`${l.reason.message}${quadro ? ' Os cards abaixo são da última leitura.' : ''}`);
  desenhar();
  // With the whole board out, its error is enough; the other two only speak when the failure is theirs alone.
  const foraDoAr = l.status === 'rejected';
  if (h.status === 'fulfilled') desenharHoje(h.value);
  $('hoje').hidden = h.status === 'rejected'; $('hoje-erro').hidden = h.status === 'fulfilled' || foraDoAr;
  if (c.status === 'fulfilled' && !mudandoPausa) desenharPausa(c.value.pausado);
  if (b.status === 'fulfilled') trocarOpcoesDaBusca(b.value.opcoes);
  const ultima = b.status === 'fulfilled' ? b.value.buscas[0] : null;
  trocarTexto($('ultima-busca'), ultima ? fraseDaBusca(ultima) : b.status === 'rejected' && !foraDoAr ? 'Não deu para ler a última busca.' : '');
  $('quadro-status').textContent = '';
  $('quadro').removeAttribute('aria-busy');
  if (aberto) lerConversa();
}
function falhou(texto) { trocarTexto($('quadro-erro-texto'), texto); $('quadro-erro').hidden = false; }

let pedindoLote = false;
$('filtro-espera').addEventListener('click', () => { soEsperando = !soEsperando; pedindoLote = false; mostrarFalha('lote-erro'); abertos.clear(); desenhar(); });
// Two taps: the first asks confirmation on the button itself, the second hands back.
$('devolver-lote').addEventListener('click', async () => {
  const b = $('devolver-lote'), ids = quadro.leads.filter((l) => l.esperando && l.etapa !== 'perdido').map((l) => l.id);
  if (!pedindoLote) { pedindoLote = true; b.textContent = `Confirmar: devolver ${ids.length}`; setTimeout(() => { if (pedindoLote) { pedindoLote = false; desenhar(); } }, 6000); return; }
  pedindoLote = false; b.disabled = true; mostrarFalha('lote-erro');
  try {
    const { devolvidos, ignorados } = await pedir(rota('devolver-em-lote'), { ids });
    avisar(`${devolvidos} devolvido${devolvidos === 1 ? '' : 's'} ao agente.${ignorados ? ` ${ignorados} ficou como estava.` : ''}`);
    await ler();
  } catch (e) { mostrarFalha('lote-erro', e.message); }
  finally { b.disabled = false; desenhar(); }
});
function filtrar() { quadro = null; abertos.clear(); desenhar(); $('quadro-erro').hidden = true; $('quadro-status').textContent = 'Carregando o quadro…'; ler(); }
$('filtro-nicho').addEventListener('change', filtrar);
$('filtro-canal').addEventListener('change', filtrar);
$('quadro-tentar').addEventListener('click', () => ler());
estreita.addEventListener('change', desenhar);

// ---------- the lead conversation ----------
let aberto = null, conversaNaTela = '';
function desenharLead(l) {
  aberto = l;
  $('lead-nome').textContent = nomeDe(l);
  $('lead-onde').textContent = [l.cidade, CANAL[l.canal], nomeDoNicho(l.nicho), l.rotulo].filter(Boolean).join(' · ');
  $('lead-marcas').replaceChildren(...marcasDe(l).childNodes);
  $('lead-com-quem').textContent = l.marcas.assumida ? 'Esta conversa está com você. O agente não escreve aqui.' : 'Esta conversa está com o agente.';
  $('lead-assumir').textContent = l.marcas.assumida ? 'Devolver' : 'Assumir';
  desenharPassagem(l);
}
// Buttons fitting the stage: client leaves approached and conversations; delivered, only from client; lost does not apply to client.
const CONVERSA = ['abordada', 'respondeu', 'viu-exemplo', 'viu-print', 'negociando', 'call'];
let formAberto = null;
function desenharPassagem(l) {
  $('espera-motivo').textContent = l.esperando ? `· ${l.esperando.motivo}` : '';
  $('lead-espera').hidden = !l.esperando;
  const pode = { cliente: CONVERSA.includes(l.etapa), entregue: l.etapa === 'entrada-paga', perdido: CONVERSA.includes(l.etapa) || l.etapa === 'fila',
    devolver: l.etapa !== 'perdido' && (l.marcas.assumida || Boolean(l.esperando)) };
  for (const b of $('lead-passagem').querySelectorAll('button')) b.hidden = !pode[b.dataset.passagem];
  $('lead-passagem').hidden = !Object.values(pode).some(Boolean) || formAberto !== null;
  $('passagem-form').hidden = formAberto === null;
}
function fala(m) {
  const li = el('li', `fala${m.deMim ? ' minha' : ''}`);
  // The database keeps a marker in place of the PIX key.
  li.append(el('small', '', `${m.deMim ? 'Enviada' : 'Loja'} · ${dataHora.format(m.ts)}`), el('p', '', m.texto ? m.texto.replaceAll('{{pix}}', '[chave PIX]') : 'Mensagem sem texto.'));
  return li;
}
function abrirLead(l) {
  conversaNaTela = ''; formAberto = null;
  $('conversa').replaceChildren();
  for (const id of ['conversa-vazia', 'conversa-cortada', 'conversa-erro', 'lead-acao-erro']) $(id).hidden = true;
  $('conversa-carregando').hidden = false;
  desenharLead(l);
  $('lead').showModal(); $('lead-nome').focus();
  lerConversa();
}
let voltaDaConversa = 0;
async function lerConversa() {
  const minha = ++voltaDaConversa, { id } = aberto;
  let lido, falha;
  try { lido = await pedir(rota(`lead?id=${id}`)); } catch (e) { falha = e; }
  if (minha !== voltaDaConversa || aberto?.id !== id) return;
  // Opens at the newest; then only scrolls down if the person was already at the end.
  const rolo = $('lead-rolo'), noFim = !conversaNaTela || rolo.scrollHeight - rolo.scrollTop - rolo.clientHeight < 40;
  const descer = () => { if (noFim) rolo.scrollTop = rolo.scrollHeight; };
  $('conversa-carregando').hidden = true;
  $('conversa-erro').hidden = !falha;
  if (falha) {
    trocarTexto($('conversa-erro-texto'), `${falha.message}${$('conversa').children.length ? ' As mensagens acima são da última leitura.' : ''}`);
    $('conversa-vazia').hidden = true;
    return descer();
  }
  desenharLead(lido.lead);
  const { mensagens } = lido, agora = JSON.stringify(mensagens);
  $('conversa-vazia').hidden = mensagens.length > 0;
  $('conversa-cortada').hidden = mensagens.length < 100;
  if (agora === conversaNaTela) return;
  conversaNaTela = agora;
  $('conversa').replaceChildren(...mensagens.map(fala));
  descer();
}
const FORMS = {
  cliente: { rotulo: 'Quanto foi combinado, em reais? (opcional)', ok: 'Virou cliente', campo: { inputMode: 'decimal', placeholder: 'ex.: 847' } },
  perdido: { rotulo: 'Por que foi perdido?', ok: 'Marcar como perdido', campo: { required: true, maxLength: 300 } },
};
// Accepts 847, 847,50 and 1.000,50 (thousands dot).
const reais = (v) => Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(v) ? v.replaceAll('.', '').replace(',', '.') : v.replace(',', '.'));
const CORPO = { cliente: (v) => (v ? { preco: reais(v) } : {}), perdido: (v) => ({ motivo: v }) };
function abrirForm(qual) {
  formAberto = qual; const f = FORMS[qual], c = $('passagem-campo');
  c.value = ''; c.required = Boolean(f.campo.required); c.maxLength = f.campo.maxLength ?? 40; c.inputMode = f.campo.inputMode ?? ''; c.placeholder = f.campo.placeholder ?? '';
  $('passagem-rotulo').textContent = f.rotulo; $('passagem-ok').textContent = f.ok;
  desenharPassagem(aberto); c.focus();
}
function fecharForm() { formAberto = null; desenharPassagem(aberto); $('lead-passagem').querySelector('button:not([hidden])')?.focus(); }
async function passar(qual, corpo) {
  const { id } = aberto, nome = nomeDe(aberto), botoes = [...$('lead-passagem').querySelectorAll('button'), $('passagem-ok'), $('passagem-volta')];
  for (const b of botoes) b.disabled = true; mostrarFalha('lead-acao-erro'); avisar();
  voltaDaConversa++;
  try {
    const { lead } = await pedir(rota(`lead/${qual}`), { id, ...corpo });
    formAberto = null;
    if (aberto?.id === id) { voltaDaConversa++; desenharLead(lead); }
    ler();
  } catch (e) {
    if (aberto?.id === id) { mostrarFalha('lead-acao-erro', e.message); lerConversa(); }
    else avisar(`${nome}: não deu certo.`, e.message);
  } finally { for (const b of botoes) b.disabled = false; }
}
$('lead-passagem').addEventListener('click', (e) => {
  const qual = e.target.closest('button')?.dataset.passagem;
  if (!qual) return;
  mostrarFalha('lead-acao-erro');
  if (FORMS[qual]) abrirForm(qual); else passar(qual, {});
});
$('passagem-volta').addEventListener('click', fecharForm);
$('passagem-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const v = $('passagem-campo').value.trim();
  if (formAberto === 'cliente' && v && !(reais(v) > 0)) return mostrarFalha('lead-acao-erro', 'Digite o preço em reais, só números.');
  if (formAberto === 'perdido' && !v) return mostrarFalha('lead-acao-erro', 'Diga por que foi perdido.');
  passar(formAberto, CORPO[formAberto](v));
});
$('conversa-tentar').addEventListener('click', () => lerConversa());
$('lead-assumir').addEventListener('click', async () => {
  const botao = $('lead-assumir'), { id, marcas } = aberto, nome = nomeDe(aberto), comFoco = document.activeElement === botao;
  botao.disabled = true; mostrarFalha('lead-acao-erro'); avisar();
  voltaDaConversa++; // the read already sent would bring the old mark
  try {
    const { lead } = await pedir(rota('lead/assumir'), { id, assumir: !marcas.assumida });
    // Again: a reread may have left mid-request, with the old mark.
    if (aberto?.id === id) { voltaDaConversa++; desenharLead(lead); }
    ler();
  } catch (e) {
    if (aberto?.id === id) { mostrarFalha('lead-acao-erro', e.message); lerConversa(); }
    else avisar(`${nome}: não deu para ${marcas.assumida ? 'devolver' : 'assumir'}.`, e.message);
  } finally { botao.disabled = false; if (comFoco) devolverFoco(botao); }
});
$('lead').addEventListener('close', () => { const id = aberto?.id; aberto = null; focarCard(id); });

// ---------- Pause and Resume ----------
// Paused is the agent's, not the lead's: no opening or reminder goes out; replies go on.
let mudandoPausa = false, pausado = false;
function desenharPausa(sim) {
  pausado = sim;
  const b = $('pausar'); b.hidden = false; b.textContent = sim ? 'Retomar' : 'Pausar'; b.setAttribute('aria-pressed', String(sim));
  $('pausado-aviso').hidden = !sim;
}
$('pausar').addEventListener('click', async () => {
  const b = $('pausar'), comFoco = document.activeElement === b;
  mudandoPausa = true; b.disabled = true; mostrarFalha('pausar-erro');
  try { desenharPausa((await pedir(rota('controle'), { pausado: !pausado })).pausado); }
  catch (e) { mostrarFalha('pausar-erro', e.message); }
  finally { mudandoPausa = false; b.disabled = false; if (comFoco) devolverFoco(b); }
});

// ---------- Search ----------
// Only what Search accepts: active niche and its cities. null = could not read yet.
let opcoesDaBusca = null, enviando = false, abertura = 0;
function trocarOpcoesDaBusca(novas) {
  if (JSON.stringify(novas) === JSON.stringify(opcoesDaBusca)) return;
  opcoesDaBusca = novas;
  opcoes($('busca-nicho'), novas);
  desenharCidades();
}
function desenharCidades() {
  const cidades = opcoesDaBusca?.find((n) => n.slug === $('busca-nicho').value)?.cidades ?? [], n = cidades.length;
  opcoes($('busca-cidade'), n ? [{ slug: '', nome: `Todas (${n} cidade${n === 1 ? '' : 's'})` }, ...cidades.map((c) => ({ slug: c, nome: c }))] : []);
  mostrarFalha('busca-impede', n ? '' : !opcoesDaBusca ? 'Não deu para ler os nichos. Espere um pouco ou recarregue a página.'
    : !opcoesDaBusca.length ? 'Nenhum nicho ativo para buscar. Ative ou cadastre um no Configurar do agente.'
      : 'Este nicho não tem nenhuma cidade para buscar. Cadastre uma no Configurar do agente.');
  $('busca-nicho').disabled = !opcoesDaBusca?.length; $('busca-cidade').disabled = !n;
  $('busca-enviar').disabled = enviando || !n;
}
$('busca-nicho').addEventListener('change', () => { $('busca-cidade').value = ''; desenharCidades(); });
$('abrir-busca').addEventListener('click', () => {
  abertura++;
  mostrarFalha('busca-erro'); $('busca-avisos').hidden = true; $('busca-enviar').hidden = false;
  desenharCidades();
  $('busca').showModal();
});
$('busca-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const botao = $('busca-enviar'), minha = abertura, comFoco = document.activeElement === botao;
  if (botao.disabled || botao.hidden) return;
  const naJanela = () => $('busca').open && abertura === minha;
  enviando = true; botao.disabled = true; mostrarFalha('busca-erro'); avisar();
  try {
    const { avisos } = await pedir(rota('buscar'), { nicho: $('busca-nicho').value, cidade: $('busca-cidade').value });
    const linhas = avisos.length ? ['A busca começou, mas atenção:', ...avisos] : [];
    if (naJanela()) $('busca-cidade').value = ''; // closed and reopened, the city is already the next search's
    if (!naJanela()) avisar(...linhas);
    else if (linhas.length) {
      $('busca-avisos').replaceChildren(...linhas.map((l) => el('p', '', l)));
      $('busca-avisos').hidden = false; botao.hidden = true; $('busca-fechar').focus();
    } else $('busca').close();
    ler();
  } catch (falha) {
    if (naJanela()) mostrarFalha('busca-erro', falha.message);
    else avisar('A busca não começou.', falha.message);
  } finally { enviando = false; desenharCidades(); if (comFoco) devolverFoco(botao); }
});
$('recado-fechar').addEventListener('click', () => avisar());
$('busca-fechar').addEventListener('click', () => $('busca').close());
$('lead-fechar').addEventListener('click', () => $('lead').close());
for (const id of ['lead', 'busca']) $(id).addEventListener('click', (e) => { if (e.target === $(id)) $(id).close(); });

// Reread every 10 s only with the tab in view; hidden or left, the clock stops.
let relogio = null;
function parar() { if (relogio !== null) { clearTimeout(relogio); relogio = null; } }
function agendar() { parar(); if (!document.hidden) relogio = setTimeout(async () => { relogio = null; await ler(); agendar(); }, PERIODO); }
document.addEventListener('visibilitychange', () => { if (document.hidden) parar(); else ler().then(agendar); });
addEventListener('pagehide', parar);
addEventListener('pageshow', (e) => { if (e.persisted && !document.hidden) ler().then(agendar); });

if (!agente) {
  falhou('Abra o quadro pela conversa do agente.');
  $('quadro-tentar').hidden = true; $('quadro-status').textContent = ''; $('quadro').removeAttribute('aria-busy');
} else {
  pedir(`/api/agentes?id=${encodeURIComponent(agente)}`).then((r) => { $('quadro-agente').textContent = r.agentes[0].nome; }).catch(() => { /* the board holds without the name */ });
  ler().then(agendar);
}
