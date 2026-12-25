// Settings screen (/agente?id=): the character and channels, the agent text (Save) and what writes at once (accounts, switches,
// character, model, routines, people), each in a window. The drawing and measures: DESIGN.md, "Configure agent".
import { tx, txHtml } from './idioma.mjs';
import { NOMES_DOS_PERSONAGENS, limiteInstrucoes, pastilhaDaConta } from '/agente-form.mjs';
import { escapar, mostrarPersonagem } from '/personagens.mjs';
import { nomeDaConta } from '/nomes-contas.mjs';
import { pegar, pegarGuardado, enviar } from '/agente-api.mjs';
import { csrfDaRede } from '/pegar-rapido.mjs';
import { montarEsteira } from '/esteira-config.mjs';
import { montarProspeccao } from '/prospeccao-config.mjs';
import { mostrarAviso } from '/toast.mjs';
import { acaoComEtapas, esperarTela } from '/espera.mjs';
import { montarCanais } from '/canais.mjs';
import { montarSozinho } from '/agente-sozinho.mjs';
import { criarJanela, ICONE, ligarOpcoes, marcarOpcao, opcaoHtml } from '/agente-janelas.mjs';
import { casas, linhasDasContas, nomeDoServico, porServico } from '/agente-pecas.mjs';
import { criarGravador } from '/gravar-na-hora.mjs';
import { montarMelhorar } from '/melhorar-texto.mjs';
import { pedir } from '/projetos-comum.mjs';
import { NOMES_DO_ESFORCO, iconeDoModelo } from '/seletor-modelo.mjs';
import { maiuscula } from '/chat-forma.mjs';
import { listaEmTexto } from '/numeros.mjs';
import { escolhaLembrada } from '/preferencias.mjs';
import { agenteVe, janelasDeAcesso, ROTA as ROTA_ACESSO } from '/acesso-projetos.mjs';
import { mountOpenSource, openSourceHtml } from '/open-source-config.mjs';

const raiz = document.getElementById('config'), $ = (id) => document.getElementById(id);
const id = new URLSearchParams(location.search).get('id') ?? '';
// All page reads go out right at the start, together: each part waits only for its own response, without a queue of round trips.
// (From Brazil to the VPS, each round trip costs ~280 ms.) They open from what the browser kept on the last visit (pegar-rapido.mjs);
// new network data, if changed, falls into `novas` and its part redraws (see `aplicarNovas`). The csrf of every POST is the network one.
const novas = {};
let aoChegar = () => {};
const cedo = (chave, url) => { const p = pegarGuardado(url, (dado) => { novas[chave] = dado; aoChegar(); }); p.catch(() => {}); return p; };
const daRede = (url) => { const p = pegar(url); p.catch(() => {}); return p; };
const leituras = {
  agente: cedo('agente', `/api/agentes?id=${encodeURIComponent(id)}`), opcoes: cedo('opcoes', '/api/agentes/opcoes'), rotinas: cedo('rotinas', '/api/rotinas'),
  pessoas: cedo('pessoas', '/api/pessoas'), agentes: cedo('agentes', '/api/agentes'), perfil: cedo('perfil', '/api/perfil'), memoria: cedo('memoria', '/api/perfil/memoria'),
  // The channels (canais.mjs) always read from the network: their state changes while connecting.
  telegram: daRede(`/api/agentes/telegram?id=${encodeURIComponent(id)}`),
  // The agent's number: every agent has the panel; a pipeline or prospecting one answers 404 and the panel does not show.
  whatsapp: daRede(`/api/canal-whatsapp?agente=${encodeURIComponent(id)}`), andamento: daRede(`/api/canal-whatsapp/andamento?agente=${encodeURIComponent(id)}`),
};
const csrf = csrfDaRede;

function naoExiste(texto) {
  document.title = tx('Configurar agente · Revy Agents');
  raiz.innerHTML = txHtml`<div class="nao-existe"><p>${escapar(texto)}</p><a class="cf-bt" href="/">Voltar para a Equipe</a></div>`;
}
const confere = (agentes, opcoes) => {
  if (!agentes.agentes?.[0] || !Array.isArray(opcoes.contas)) throw Object.assign(new Error(tx('O painel respondeu de um jeito inesperado.')), { status: 502 });
};

let agente, opcoes, rotinas = null, pessoas = null, todos = null;
try {
  const [a, o] = await esperarTela(() => Promise.all([leituras.agente, leituras.opcoes]));
  confere(a, o);
  agente = a.agentes[0]; opcoes = o;
} catch (e) {
  naoExiste(e.status === 404 ? tx('Esse agente não existe mais.') : e.status === 403 ? tx('Só o dono configura agentes.') : e.message);
  throw e;
}
const ehRevy = agente.revy === true;
// The open source agent has no accounts, learning, channels, routines, projects or people: its column is its own.
const openSource = agente.tipo === 'open-source' && Boolean(agente.openSource);

// ---- the fixed drawing of the screen; data enters by the `pintar…` functions ----
const campo = (c, rotulo, max, exemplo = '', extra = '') => `<div class="cf-campo ${c}"><label class="cf-rot" for="cf-${c}">${rotulo}</label><input id="cf-${c}" data-af="${c}" maxlength="${max}" autocomplete="off" placeholder="${exemplo}"${extra}></div>`;
const casa = (idDela, rotulo) => `<button type="button" class="cf-lin" id="${idDela}"><span>${rotulo}</span><small></small>${ICONE.seta}</button>`;
const BRILHO = '<svg class="cf-i brilho" viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 2 6 7 3-7 2-2 7-3-7-6-2 6-3Z"/></svg>';
const primeira = agente.esteira ? casa('abre-esteira', tx('Etapas')) : agente.prospeccao ? casa('abre-prospeccao', tx('Prospecção')) : agente.tipo === 'comum' && opcoes.seletores?.comum?.modelos?.length ? casa('abre-modelo', tx('Modelo')) : '';
raiz.innerHTML = txHtml`<header class="cf-topo"><a class="cf-volta voltar" href="/conversa?agente=${encodeURIComponent(id)}">${ICONE.volta}<span>Voltar para a conversa</span></a>
<div class="cf-titulo"><h1 id="t-config"></h1><p class="cf-erro" id="erro" role="alert" hidden></p>
<div class="cf-fim"><div class="cf-salva" id="barra-salvar"><div class="aguarde" id="espera" role="status" aria-live="polite"></div><button type="button" class="cf-bt nu" id="desfazer" hidden>Desfazer</button><button type="button" class="cf-bt cheio" id="salvar" disabled></button></div>${ehRevy ? '' : `<button type="button" class="cf-ico" id="apagar-abrir">${ICONE.lixo}</button>`}</div></div></header>
<div class="cf-tela"><section class="cf-cena" id="cena" aria-label="${openSource ? tx('Personagem') : tx('Personagem e canais')}"><button type="button" class="cf-troca" id="trocar-p">${ICONE.troca}<span>Trocar personagem</span></button><div class="cf-fig"><img id="boneco" alt=""></div><div class="cf-canais" id="canais"></div></section>
<div class="cf-colunas"><section class="cf-col" id="form" aria-label="Quem ele é"><div class="cf-tres${ehRevy ? ' dois' : ''}">${campo('nome', tx('Nome'), 40)}${campo('papel', tx('Papel'), 20, tx('Assistente'), ` title="${tx('Etiqueta curta ao lado do nome na lista.')}"`)}${ehRevy ? '' : `${campo('grupo', tx('Grupo'), 30, tx('Trabalho'), ` list="cf-grupos" title="${tx('Agentes do mesmo grupo ficam juntos na lista.')}"`)}<datalist id="cf-grupos"></datalist>`}</div>
${campo('faz', tx('O que faz'), 160, tx('Uma frase. Aparece no cartão da equipe.'))}
<div class="cf-cresce"><div class="cf-rot"><label for="cf-instrucoes">Instruções</label><span class="cf-conta-letras" data-af="contador" hidden></span><button type="button" id="melhorar">${BRILHO}<span>Melhorar com IA</span></button></div><textarea id="cf-instrucoes" data-af="instrucoes" maxlength="${limiteInstrucoes}" placeholder="Como ele deve trabalhar: o que pode fazer sozinho, o que sempre pergunta antes, o tom das respostas."></textarea></div></section>
${openSource ? openSourceHtml() : txHtml`<div class="cf-col"><section aria-labelledby="t-contas"><h2 class="cf-rot" id="t-contas">Contas que pode usar</h2><div class="cf-apps" id="apps"></div></section>
<section class="cf-aut" aria-labelledby="t-aut"><h2 class="cf-rot" id="t-aut">Ajustes</h2><div class="cf-pilha" id="ajustes"><div class="cf-lin"><span id="r-apr">Aprende com você</span><a class="cf-elo" id="notas" href="/memoria?agente=${encodeURIComponent(id)}">Memória</a><button type="button" class="cf-chave" role="switch" data-aprende aria-labelledby="r-apr"></button></div>
${primeira}${casa('abre-rotinas', tx('Rotinas'))}${casa('abre-projetos', tx('Projetos'))}${casa('abre-pessoas', tx('Pessoas'))}</div></section></div>`}</div></div>`;

// ---- what writes at once ----
const parte = (dados, pedido) => enviar('/api/agentes/parte', csrf, { id, dados, ...(pedido && { pedido }) });
const mexeu = new Set(); // what was already written from here: the read of it that went out on opening is stale
const idsDosAgentes = () => (todos ?? []).filter((x) => !x.revy).map((x) => x.id);
const usa = (p) => p.agentes === 'todos' || (Array.isArray(p.agentes) && p.agentes.includes(id));
// The person's list goes whole to the server: reads the current one before touching it, so as not to undo what changed in another tab.
async function gravarPessoa(quem, liga) {
  const agora = (await pegar('/api/pessoas')).pessoas.find((p) => p.id === quem);
  if (!agora) throw new Error(tx('Essa pessoa não está mais no painel.'));
  const atuais = agora.agentes === 'todos' ? idsDosAgentes() : agora.agentes ?? [];
  await enviar('/api/pessoas/agentes', csrf, { pessoa: quem, agentes: liga ? [...new Set([...atuais, id])] : atuais.filter((x) => x !== id) });
}
const g = criarGravador({
  async enviar(chave, valor) {
    const [tipo, qual] = [chave.split(':')[0], chave.slice(chave.indexOf(':') + 1)];
    mexeu.add(['rotina', 'pessoa', 'modelo'].includes(tipo) ? tipo : 'agente');
    if (tipo === 'os') await parte({ openSource: { [qual]: valor } });
    else if (tipo === 'conta') await parte({ conta: qual, ligada: valor });
    else if (tipo === 'rotina') await enviar('/api/rotinas/ligar', csrf, { id: qual, ligada: valor });
    else if (tipo === 'pessoa') await gravarPessoa(qual, valor);
    else if (tipo === 'modelo') await enviar('/api/perfil/preferencias', csrf, { escolha: { agente: id, modelo: valor.modelo, esforco: valor.esforco ?? null } });
    else await parte({ [chave]: valor });
  },
  aoMudar: (chave) => pintarDaChave(chave),
  aoGravar: () => mostrarAviso(tx('Salvo')),
  aoFalhar: (e) => mostrarAviso(`${e.message} ${tx('Voltou ao que estava.')}`, { ms: 8000 }),
});
const pintarDaChave = (chave) => ({ conta: pintarContas, rotina: pintarRotinas, pessoa: pintarPessoas, modelo: pintarModelo, personagem: pintarCena, aprende: pintarAprende, esteira: pintarEsteira, os: () => github?.paint() })[chave.split(':')[0]]?.();
const chaveHtml = (atributo, valor, ligada, rotulo) => `<button type="button" class="cf-chave" role="switch" ${atributo}="${escapar(valor)}" aria-checked="${ligada === true}" aria-label="${escapar(rotulo)}"></button>`;
// Redraws a list without taking focus off the switch the person is on.
function trocarLista(caixa, html, atributo) {
  const foco = caixa.contains(document.activeElement) ? document.activeElement.getAttribute(atributo) : null;
  caixa.innerHTML = html;
  if (foco !== null) (caixa.querySelector(`[${atributo}="${CSS.escape(foco)}"]`) ?? caixa.querySelector('button,a[href]'))?.focus({ preventScroll: true });
}

// ---- personagem ----
let naCena = null;
function pintarCena() {
  const p = g.valor('personagem');
  if (naCena === p) return;
  $('cena').classList.remove(`cor-${naCena}`); $('cena').classList.add(`cor-${p}`);
  mostrarPersonagem($('boneco'), p);
  if (naCena) { $('boneco').classList.remove('pula'); void $('boneco').offsetWidth; $('boneco').classList.add('pula'); }
  naCena = p;
  marcarOpcao(elenco, p);
}
const jPersonagem = criarJanela({ id: 'dlg-personagem', titulo: tx('Escolha o personagem') });
jPersonagem.meio.innerHTML = `<div class="cf-elenco" role="radiogroup" aria-labelledby="dlg-personagem-t">${opcoes.personagens.map((p) => { const n = escapar(NOMES_DOS_PERSONAGENS[p] ?? p); return opcaoHtml(escapar(p), `<img src="/personagens/${escapar(p)}-rosto.png" alt="" loading="lazy">`, ` class="cor-${escapar(p)}" aria-label="${n}" title="${n}"`); }).join('')}</div>`;
const elenco = jPersonagem.meio.firstElementChild;
ligarOpcoes(elenco, (p, { clique }) => { g.mudar('personagem', p); if (clique) jPersonagem.fechar(); });
$('trocar-p').addEventListener('click', () => jPersonagem.abrir());

// ---- contas ----
const ordem = new Map(), jContas = criarJanela({ id: 'dlg-contas' });
let aberto = null; // the service of the accounts window; 'todas' in the whole list
// An account the agent keeps but that vanished from the options: shows disconnected until someone removes or reconnects.
const contas = () => {
  const vivas = new Set(opcoes.contas.map((c) => c.id));
  return [...opcoes.contas.map((c) => ({ ...c, ligada: g.valor(`conta:${c.id}`) === true })), ...(ehRevy ? [] : agente.contas.filter((c) => !vivas.has(c.id) && g.valor(`conta:${c.id}`) !== false).map((c) => ({ ...c, perdida: true })))];
};
const marca = (toolkit) => pastilhaDaConta({ toolkit, marca: opcoes.contas.find((c) => c.toolkit === toolkit)?.marca ?? opcoes.marcas?.[toolkit] });
const linhaDaConta = ({ conta: c, nome, endereco }) => `<li class="cf-item${c.perdida ? ' desconectada' : ''}"><span class="cf-txt"><b>${escapar(nome)}</b>${c.perdida ? txHtml('<small>Desconectada</small>') : endereco ? `<small>${escapar(endereco)}</small>` : ''}</span>${c.perdida
  ? txHtml`<a class="cf-bt" href="/conexoes">Reconectar</a><button type="button" class="cf-bt nu" data-tirar="${escapar(c.id)}" aria-label="${escapar(tx`Tirar ${nome}`)}">Tirar</button>`
  : chaveHtml('data-c', c.id, c.ligada, `${nomeDoServico(c.toolkit)}, ${nome}${endereco ? `, ${endereco}` : ''}`)}</li>`;
function pintarContas() {
  if (openSource) return;
  const servicos = porServico(contas(), ordem), { visiveis, resto } = casas(servicos);
  const quadro = (s) => {
    const estado = s.ligadas === 1 ? tx('1 ligada') : s.ligadas ? tx`${s.ligadas} ligadas` : tx('nenhuma ligada');
    return `<button type="button" class="cf-app${s.ligadas ? '' : ' off'}" id="app-${escapar(s.toolkit)}" data-servico="${escapar(s.toolkit)}" aria-label="${escapar(`${s.nome}: ${estado}${s.perdidas ? `, ${tx('desconectada')}` : ''}`)}">${pastilhaDaConta(s.contas.find((c) => c.marca) ?? s.contas[0])}<span>${escapar(s.nome)}</span>${s.ligadas > 1 ? `<b>${s.ligadas}</b>` : ''}${s.perdidas ? ICONE.solta : ''}</button>`;
  };
  const fim = resto ? `<button type="button" class="cf-app mais" id="app-todas" data-servico="todas" aria-label="${tx`Ver as contas de todos os serviços, mais ${resto}`}"><strong>+${resto}</strong></button>`
    : `<a class="cf-app mais${servicos.length ? '' : ' so'}" href="/conexoes">${ICONE.mais}<span>${servicos.length ? tx('Conectar') : tx('Conectar uma conta')}</span></a>`;
  trocarLista($('apps'), visiveis.map(quadro).join('') + fim, 'data-servico');
  if (!aberto) return;
  const todas = aberto === 'todas', dele = todas ? servicos : servicos.filter((s) => s.toolkit === aberto);
  // Removed the last account of the service: its window has nothing more to show.
  if (!dele.length) { jContas.fechar(); return; }
  jContas.titulo.innerHTML = todas ? tx('Contas que pode usar') : `${marca(aberto)}${escapar(dele[0].nome)}`;
  trocarLista(jContas.meio, dele.map((s) => `${todas ? `<h3 class="cf-servico">${marca(s.toolkit)}${escapar(s.nome)}</h3>` : ''}<ul>${linhasDasContas(s.contas).map(linhaDaConta).join('')}</ul>`).join('')
    + `<a class="cf-bt larga" href="/conexoes">${ICONE.mais}${tx('Conectar outra')}</a>`, 'data-c');
}
$('apps')?.addEventListener('click', (ev) => { const b = ev.target.closest('[data-servico]'); if (!b) return; aberto = b.dataset.servico; pintarContas(); jContas.abrir('[role=switch], a[href], button'); });
jContas.el.addEventListener('close', () => { aberto = null; });
jContas.meio.addEventListener('click', (ev) => {
  const c = ev.target.closest('[data-c]'), t = ev.target.closest('[data-tirar]');
  if (c) g.mudar(`conta:${c.dataset.c}`, c.getAttribute('aria-checked') !== 'true');
  else if (t) g.mudar(`conta:${t.dataset.tirar}`, false);
});

// ---- learns with you and acts on its own ----
const chaveAprende = raiz.querySelector('[data-aprende]');
function pintarAprende() { chaveAprende?.setAttribute('aria-checked', String(g.valor('aprende') === true)); }
chaveAprende?.addEventListener('click', () => g.mudar('aprende', g.valor('aprende') !== true));
function pintarNotas(memoria) {
  if (openSource) return;
  const n = memoria?.agentes?.find((a) => a.id === id)?.itens?.length ?? 0;
  $('notas').textContent = n > 1 ? tx`${n} anotações` : n ? tx('1 anotação') : tx('Memória');
}
const sozinho = openSource ? { receber() {} } : montarSozinho({ atual: () => agente, csrf, marca, aoMudar: () => { mexeu.add('agente'); document.dispatchEvent(new Event('revy-agentes')); } });
if (!openSource) $('ajustes').firstElementChild.after(sozinho.chave, sozinho.sempre);

// ---- conversation model (the same the chat selector remembers for this agent) ----
const seletor = opcoes.seletores?.comum ?? { modelos: [], padrao: null };
const doRef = (ref) => seletor.modelos.find((m) => m.ref === ref || m.versoes?.some((v) => v.ref === ref));
let jModelo = null;
function modeloDe(perfil) {
  const e = escolhaLembrada(perfil?.escolhas, id, seletor.modelos.filter((m) => m.disponivel)), m = doRef(e?.modelo ?? seletor.padrao?.modelo) ?? seletor.modelos.find((x) => x.disponivel) ?? seletor.modelos[0];
  return { modelo: e?.modelo ?? m?.ref, esforco: e?.esforco ?? (e ? m?.padrao : seletor.padrao?.esforco ?? m?.padrao) ?? null };
}
const nomeDoEsforco = (e) => (e === 'off' ? tx('Nenhum') : maiuscula(NOMES_DO_ESFORCO[e] ?? e));
const versaoDe = (m, ref) => m?.versoes?.find((v) => v.ref === ref) ?? m?.versoes?.find((v) => v.ref === m.versaoPadrao) ?? m?.versoes?.[0];
function pintarModelo() {
  const e = g.valor('modelo'), m = doRef(e?.modelo); if (!m || !$('abre-modelo')) return;
  const versao = versaoDe(m, e.modelo);
  $('abre-modelo').querySelector('small').textContent = [versao ? `${m.nome} ${versao.nome}` : m.nome, e.esforco && nomeDoEsforco(e.esforco).toLowerCase()].filter(Boolean).join(', ');
  if (!jModelo) return;
  const [ias, versoes, esforcos] = ['ias', 'versoes', 'esforcos'].map((x) => jModelo.el.querySelector(`#${x}`));
  marcarOpcao(ias, m.ref);
  versoes.hidden = !m.versoes; versoes.innerHTML = (m.versoes ?? []).map((v) => opcaoHtml(escapar(v.ref), escapar(v.nome))).join(''); marcarOpcao(versoes, versao?.ref);
  jModelo.el.querySelector('#bloco-esforco').hidden = !m.esforcos?.length;
  esforcos.innerHTML = (m.esforcos ?? []).map((x) => opcaoHtml(escapar(x), escapar(nomeDoEsforco(x)))).join(''); marcarOpcao(esforcos, e.esforco);
}
if ($('abre-modelo')) {
  jModelo = criarJanela({ id: 'dlg-modelo', titulo: tx('Modelo') });
  jModelo.meio.innerHTML = txHtml`<div class="cf-ias" id="ias" role="radiogroup" aria-labelledby="dlg-modelo-t">${seletor.modelos.map((m) => opcaoHtml(escapar(m.ref), `${iconeDoModelo(m.ref, m.nome)}<span>${escapar(m.nome)}</span>`, m.disponivel ? '' : ' aria-disabled="true"')).join('')}</div><div class="cf-esf" id="versoes" role="radiogroup" aria-label="Versão"></div><div id="bloco-esforco"><h3 class="cf-rot" id="t-esforco">Esforço</h3><div class="cf-esf" id="esforcos" role="radiogroup" aria-labelledby="t-esforco"></div></div><p class="cf-nota">Vale para as conversas novas com ele aqui no painel.</p>`;
  ligarOpcoes($('ias'), (ref) => { const m = doRef(ref); if (m !== doRef(g.valor('modelo').modelo)) g.mudar('modelo', { modelo: versaoDe(m)?.ref ?? m.ref, esforco: m.padrao ?? null }); }, (ref) => mostrarAviso(doRef(ref)?.aviso ?? tx('Esse modelo não está disponível agora.'), { ms: 6000 }));
  ligarOpcoes($('versoes'), (ref) => g.mudar('modelo', { ...g.valor('modelo'), modelo: ref }));
  ligarOpcoes($('esforcos'), (e) => g.mudar('modelo', { ...g.valor('modelo'), esforco: e }));
  $('abre-modelo').addEventListener('click', () => jModelo.abrir('#ias [aria-checked=true]'));
}

// ---- rotinas ----
const jRotinas = criarJanela({ id: 'dlg-rotinas', titulo: tx('Rotinas') });
jRotinas.meio.innerHTML = '<ul id="rotinas"></ul>';
const minhas = () => (Array.isArray(rotinas?.rotinas) ? rotinas.rotinas.filter((r) => r.agente === id) : null);
function pintarRotinas() {
  if (openSource) return;
  const l = minhas(); $('abre-rotinas').hidden = !l; if (!l) return; // routines module off: the slot vanishes
  const n = l.filter((r) => g.valor(`rotina:${r.id}`)).length;
  $('abre-rotinas').querySelector('small').textContent = !l.length ? tx('Nenhuma ainda') : n > 1 ? tx`${n} ligadas` : n ? tx('1 ligada') : tx('Desligadas');
  // Without a short sentence for the time (HORARIO_PERSONALIZADO in ops/aprovacao/crons.mjs): the raw cron stays in the tip.
  trocarLista($('rotinas'), l.map((r) => `<li class="cf-item"><span class="cf-txt"><b>${escapar(r.nome)}</b><small${r.personalizado && r.horario ? ` title="${escapar(r.horario)}"` : ''}>${escapar(r.quando ?? '')}</small></span>${chaveHtml('data-r', r.id, g.valor(`rotina:${r.id}`), r.nome)}</li>`).join('') || txHtml('<li class="cf-nota">Nenhuma rotina ainda. Peça uma na conversa.</li>'), 'data-r');
}
function receberRotinas(r) { rotinas = r; for (const x of minhas() ?? []) g.receber(`rotina:${x.id}`, x.ligada === true); pintarRotinas(); }
$('rotinas').addEventListener('click', (ev) => { const b = ev.target.closest('[data-r]'); if (b) g.mudar(`rotina:${b.dataset.r}`, b.getAttribute('aria-checked') !== 'true'); });
$('abre-rotinas')?.addEventListener('click', () => jRotinas.abrir());

// ---- projects: which it can see (the same list as "Who can see" in the project) ----
let acessoLido = null;
function pintarProjetos(d) {
  acessoLido = d;
  const a = d.agentes.find((x) => x.id === id), n = a ? d.projetos.filter((p) => agenteVe(a, p.slug)).length : 0;
  $('abre-projetos').querySelector('small').textContent = !a ? '' : a.fixo || a.modo === 'todos' ? tx('Todos') : tx`${n} de ${d.projetos.length}`;
}
const jProjetos = janelasDeAcesso({ csrf, aoLer: pintarProjetos, aoGravar: pintarProjetos });
// Without the route (or for non-owner) the line does not show; another failure keeps the line, and the window says the error.
if (!openSource) pedir(ROTA_ACESSO).then(pintarProjetos, (e) => { if (e.status === 403 || e.status === 404) $('abre-projetos').hidden = true; });
$('abre-projetos')?.addEventListener('click', () => jProjetos.doAgente(id, acessoLido));

// ---- people: who talks to it ----
// The owner and Revy have no switch: the owner uses all agents and everyone talks to Revy.
const jPessoas = criarJanela({ id: 'dlg-pessoas', titulo: tx('Pessoas') });
jPessoas.meio.innerHTML = `<ul id="quem-fala"></ul>${ehRevy ? '' : txHtml('<a class="cf-elo" id="quem-liberar" href="/pessoas">Liberar para outra pessoa</a>')}`;
const CANAL = { telegram: tx('Telegram'), whatsapp: 'WhatsApp' };
const sempreFala = (p) => p.papel === 'dono' || ehRevy;
function pintarPessoas() {
  if (openSource) return;
  $('abre-pessoas').hidden = !pessoas; if (!pessoas) return; // without the people list the slot does not show
  const l = [...pessoas].sort((a, b) => (b.papel === 'dono') - (a.papel === 'dono')), fala = l.filter((p) => sempreFala(p) || g.valor(`pessoa:${p.id}`));
  $('abre-pessoas').querySelector('small').textContent = listaEmTexto(fala.map((p) => (p.papel === 'dono' ? tx('Você') : p.nome)));
  trocarLista($('quem-fala'), l.map((p) => {
    const canais = (agente.quem?.find((q) => q.pessoa === p.id)?.canais ?? [...(p.telegram ? ['telegram'] : []), ...(p.whatsapp ? ['whatsapp'] : [])]).map((c) => CANAL[c]).filter(Boolean);
    const sub = [...(p.papel === 'dono' ? [tx('Dono')] : []), ...canais].join(', '), dica = p.papel === 'dono' ? tx('Sempre ligado para você') : tx('Todo mundo fala com a Revy');
    return `<li class="cf-item"><span class="cf-txt"><b>${escapar(p.nome)}</b>${sub ? `<small>${escapar(sub)}</small>` : ''}</span>${sempreFala(p) ? `<span class="fixo" title="${dica}">${tx('Sempre ligado')}</span>` : chaveHtml('data-p', p.id, g.valor(`pessoa:${p.id}`), p.nome)}</li>`;
  }).join(''), 'data-p');
}
function receberPessoas(p, a) { if (p) pessoas = p.pessoas; if (a) todos = a.agentes; for (const x of pessoas ?? []) if (!sempreFala(x)) g.receber(`pessoa:${x.id}`, usa(x)); pintarPessoas(); }
$('quem-fala').addEventListener('click', (ev) => { const b = ev.target.closest('[data-p]'); if (b) g.mudar(`pessoa:${b.dataset.p}`, b.getAttribute('aria-checked') !== 'true'); });
$('abre-pessoas')?.addEventListener('click', () => jPessoas.abrir());

// ---- the text: the only one waiting for Save ----
const TEXTOS = ['nome', 'papel', 'grupo', 'faz', 'instrucoes'].filter((c) => $(`cf-${c}`)), contadorDesde = 3500; // Revy has no group
const doCampo = (c) => $(`cf-${c}`), gravado = {};
let es = null, pcMudou = false, salvando = false; // `es`: the Prospecting block, which also waits for Save
const mudados = () => TEXTOS.filter((c) => doCampo(c).value.trim() !== gravado[c].trim());
const sujo = () => mudados().length > 0 || pcMudou;
function pintarBarra() {
  const s = sujo(), n = doCampo('instrucoes').value.length;
  $('salvar').disabled = !s || salvando; $('salvar').textContent = s ? tx('Salvar') : tx('Salvo'); $('desfazer').hidden = !mudados().length || salvando;
  raiz.querySelector('[data-af=contador]').hidden = n < contadorDesde; raiz.querySelector('[data-af=contador]').textContent = `${n} / ${limiteInstrucoes}`;
  if ($('salvar-pc')) { $('salvar-pc').disabled = !pcMudou || salvando; $('salvar-pc').textContent = pcMudou ? tx('Salvar') : tx('Salvo'); }
}
function escrever(textos) { for (const [c, v] of Object.entries(textos)) if (doCampo(c)) doCampo(c).value = v; pintarBarra(); }
// The stored text: goes into the field the person did not touch. `defaultValue` tells the page there is nothing to save (atualizar.mjs).
function receberTexto(a) {
  const mexidos = new Set(Object.keys(gravado).length ? mudados() : []);
  for (const c of TEXTOS) { gravado[c] = a[c] ?? ''; doCampo(c).defaultValue = gravado[c]; if (!mexidos.has(c)) doCampo(c).value = gravado[c]; }
  pintarBarra();
}
function pintarNome() {
  document.title = tx`Configurar ${agente.nome} · Revy Agents`;
  $('t-config').textContent = tx`Configurar ${agente.nome}`; $('t-config').classList.toggle('longo', agente.nome.length > 18);
  const b = $('apagar-abrir'); if (b) { b.setAttribute('aria-label', tx`Apagar ${agente.nome}`); b.title = tx`Apagar ${agente.nome}`; }
}
raiz.querySelector('#form').addEventListener('input', () => { $('erro').hidden = true; pintarBarra(); });
$('desfazer').addEventListener('click', () => { escrever(gravado); $('erro').hidden = true; doCampo('nome').focus({ preventScroll: true }); });
async function salvar() {
  if (salvando || !sujo()) return false;
  // With a window open the header stays behind it: the sentence also goes out in the warning.
  const falhou = (texto, c) => { $('erro').textContent = texto; $('erro').hidden = false; if (document.querySelector('dialog[open]')) mostrarAviso(texto, { ms: 8000 }); c?.focus(); };
  if (!doCampo('nome').value.trim()) { falhou(tx('Escreva o nome.'), doCampo('nome')); return false; }
  salvando = true; mexeu.add('agente'); $('erro').hidden = true; pintarBarra();
  let certo = false;
  try {
    const dados = Object.fromEntries(mudados().map((c) => [c, doCampo(c).value.trim()])), comPc = pcMudou;
    if (comPc) dados.prospeccao = es.estado().prospeccao;
    es?.travar(true);
    await acaoComEtapas($('espera'), (pedido) => parte(dados, pedido), { primeira: tx('Guardando o agente…') });
    const { prospeccao: _, ...textos } = dados;
    // Whoever typed while saving keeps what they typed, unsaved.
    for (const [c, v] of Object.entries(textos)) { gravado[c] = v; doCampo(c).defaultValue = v; }
    agente = { ...agente, ...textos }; if (comPc) pcMudou = false;
    pintarNome(); document.dispatchEvent(new Event('revy-agentes'));
    certo = true; mostrarAviso(es?.falta?.() || tx('Salvo'));
  } catch (e) {
    es?.travar(false);
    // A refusal speaking of a Prospecting field opens its window at the field.
    const aberta = jPc?.el.open;
    if (es && pcMudou && !aberta) jPc.abrir('[data-fechar]');
    if (!(es && pcMudou && es.apontar(e.message))) { if (es && pcMudou && !aberta) jPc.fechar(); falhou(e.message); }
  }
  es?.travar(false); salvando = false; pintarBarra();
  return certo;
}
$('salvar').addEventListener('click', salvar);
montarMelhorar({ botao: $('melhorar'), melhorar: (corpo, sinal) => enviar('/api/agentes/melhorar', csrf, corpo, sinal),
  ler: () => ({ nome: doCampo('nome').value, faz: doCampo('faz').value, instrucoes: doCampo('instrucoes').value }), trocar: escrever,
  semTexto: () => { mostrarAviso(tx('Escreva primeiro o que ele vai fazer, do seu jeito.'), { ms: 5000 }); doCampo('faz').focus(); } });

// Leaving with unsaved text: the link asks here; closing the tab, the browser asks. In the desktop app the browser would only lock the
// window, asking nothing, so there only the link question counts.
const jSair = criarJanela({ id: 'dlg-sair', titulo: tx('Sair sem salvar?') });
let destino = '';
jSair.meio.innerHTML = txHtml('<p>O texto que você mudou ainda não foi salvo.</p>');
jSair.pe.innerHTML = txHtml('<button type="button" class="cf-bt" data-sair>Sair sem salvar</button><button type="button" class="cf-bt cheio" data-salvar-sair>Salvar e sair</button>'); jSair.pe.hidden = false;
let saindo = false;
const sair = () => { saindo = true; location.assign(destino); };
jSair.pe.querySelector('[data-sair]').addEventListener('click', sair);
jSair.pe.querySelector('[data-salvar-sair]').addEventListener('click', async () => { jSair.fechar(); if (await salvar()) sair(); });
document.addEventListener('click', (ev) => {
  const a = ev.target.closest?.('a[href]');
  if (!a || !sujo() || ev.defaultPrevented || ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey || a.target === '_blank' || a.origin !== location.origin || (a.pathname === location.pathname && a.search === location.search)) return;
  ev.preventDefault(); destino = a.href;
  for (const d of document.querySelectorAll('dialog[open]')) d.close();
  jSair.abrir('[data-salvar-sair]');
}, true);
if (!window.revyApp) addEventListener('beforeunload', (ev) => { if (!saindo && (sujo() || g.pendente())) ev.preventDefault(); });
window.painelOcupado = () => sujo() || github?.pending() || salvando || g.gravando() || document.querySelector('dialog[open]') !== null;

// ---- the open source agent (open-source-config.mjs) ----
let github = null;
function receiveOpenSource(block) {
  if (!openSource || !block) return;
  agente = { ...agente, openSource: block };
  for (const field of ['state', 'repo', 'account', 'model', 'effort']) g.receber(`os:${field}`, block[field]);
  github?.paint();
}
if (openSource) {
  const sendKey = async (route, body) => receiveOpenSource((await enviar(route, csrf, { id, ...body })).openSource);
  for (const field of ['state', 'repo', 'account', 'model', 'effort']) g.receber(`os:${field}`, agente.openSource[field]);
  github = mountOpenSource({
    section: $('os'), options: opcoes, value: (f) => g.valor(`os:${f}`), change: (f, v) => g.mudar(`os:${f}`, v),
    connected: () => agente.openSource.connected === true, warn: (t) => mostrarAviso(t, { ms: 6000 }),
    async saveRepo(repo) {
      mexeu.add('agente');
      const saved = (await parte({ openSource: { repo } })).agente.openSource;
      // Another repository loses the key that was proven for the old one.
      receiveOpenSource({ ...saved, connected: saved.repo === agente.openSource.repo && agente.openSource.connected });
      mostrarAviso(tx('Salvo'));
    },
    async saveKey(token) { mexeu.add('agente'); await sendKey('/api/agentes/github-key', { token }); mostrarAviso(tx('Salvo')); },
    async removeKey() { mexeu.add('agente'); await sendKey('/api/agentes/github-key/remove', {}); mostrarAviso(tx('Salvo')); },
  });
}

// ---- the two special types ----
function pintarEsteira() {
  const e = g.valor('esteira'); if (!esteira || !e) return;
  esteira.receber(e);
  const n = Object.values(esteira.estado().esteira.etapas).filter(Boolean).length;
  $('abre-esteira').querySelector('small').textContent = n === 1 ? tx('1 ligada') : tx`${n} ligadas`;
}
let esteira = null, jPc = null;
if (agente.esteira) {
  const j = criarJanela({ id: 'dlg-esteira', titulo: tx('Como ele trabalha') }), caixa = document.createElement('div');
  caixa.id = 'esteira'; j.meio.append(caixa);
  esteira = montarEsteira({ raiz: caixa, esteira: agente.esteira, opcoes, aoMudar: () => g.mudar('esteira', esteira.estado().esteira) });
  $('abre-esteira').addEventListener('click', () => j.abrir('[role=switch]:not([disabled])'));
}
if (agente.prospeccao) {
  jPc = criarJanela({ id: 'dlg-prospeccao', titulo: tx('Prospecção'), classe: 'grande' });
  const caixa = document.createElement('div'); caixa.id = 'prospeccao'; jPc.meio.append(caixa);
  jPc.pe.innerHTML = '<button type="button" class="cf-bt cheio" id="salvar-pc" disabled></button>'; jPc.pe.hidden = false;
  es = montarProspeccao({ raiz: caixa, agente: id, bloco: agente.prospeccao, opcoes, csrf, aoMudar: () => { pcMudou = true; pintarBarra(); } });
  pcMudou = false; $('salvar-pc').addEventListener('click', salvar);
  $('abre-prospeccao').querySelector('small').textContent = tx('Envio, nichos e preços');
  $('abre-prospeccao').addEventListener('click', () => jPc.abrir('[data-fechar]'));
}

// ---- where to talk to it: the channels (canais.mjs) in a window; the scene button repeats the panel badge ----
if (!openSource) {
  const canais = montarCanais({ id, nomeAgente: agente.nome, aviso: mostrarAviso, comWhatsapp: agente.tipo === 'comum' });
  const j = criarJanela({ id: 'dlg-canal', classe: 'canal-dlg' });
  j.meio.append(canais.sec);
  const paineis = [...canais.sec.querySelectorAll('.canal')];
  const abrirCanal = (p) => {
    for (const x of paineis) x.classList.toggle('fora', x !== p);
    j.el.setAttribute('aria-labelledby', `${p.id}-t`); j.abrir('[data-fechar]');
  };
  $('canais').innerHTML = paineis.map((p) => `<button type="button" class="cf-canal" id="abre-${p.id}" data-canal="${p.id}">${pastilhaDaConta({ toolkit: p.id })}<span>${escapar(p.querySelector('h3').textContent)}<small></small></span></button>`).join('');
  const espelhar = () => {
    for (const p of paineis) {
      const b = $(`abre-${p.id}`), selo = p.querySelector('.canal-selo'), tom = ['ok', 'ruim', 'aviso'].find((t) => selo?.classList.contains(t)) ?? '';
      b.hidden = p.hidden; b.querySelector('small').className = tom;
      const texto = selo?.textContent ?? '';
      b.querySelector('small').textContent = texto === tx('Desligado') ? tx('Conectar') : texto; b.title = texto;
      if (p.hidden && j.el.open && !p.classList.contains('fora')) j.fechar();
    }
  };
  for (const p of paineis) new MutationObserver(espelhar).observe(p, { subtree: true, childList: true, attributes: true, attributeFilter: ['hidden'] });
  espelhar();
  $('canais').addEventListener('click', (ev) => { const b = ev.target.closest('[data-canal]'); if (b) abrirCanal($(b.dataset.canal)); });
  // #telegram and #whatsapp in the URL open the channel directly.
  const peloHash = () => { const p = paineis.find((x) => `#${x.id}` === location.hash && !x.hidden); if (p && !j.el.open) abrirCanal(p); };
  addEventListener('hashchange', peloHash); peloHash();
  canais.carregar({ telegram: leituras.telegram, whatsapp: leituras.whatsapp, andamento: leituras.andamento });
}

// ---- apagar ----
const dlg = $('apagar');
$('apagar-abrir')?.addEventListener('click', () => {
  const n = minhas()?.length ?? 0, sim = $('apagar-sim'), msg = $('apagar-erro'), nao = $('apagar-nao');
  $('apagar-titulo').textContent = tx`Apagar ${agente.nome}?`;
  $('apagar-texto').textContent = tx`${agente.nome} sai da equipe.${n === 1 ? tx(' A rotina dele passa para a Revy, desligada, e só volta a rodar se você ligar.') : n > 1 ? tx` As ${n} rotinas dele passam para a Revy, desligadas, e só voltam a rodar se você ligar.` : ''} Os arquivos dele são apagados.`;
  msg.textContent = ''; sim.textContent = tx`Apagar ${agente.nome}`; sim.disabled = false;
  sim.onclick = async () => {
    sim.disabled = nao.disabled = true; msg.textContent = '';
    try { await acaoComEtapas($('apagar-espera'), (pedido) => enviar('/api/agentes/apagar', csrf, { id, pedido }), { primeira: tx('Apagando o agente…'), manter: true }); saindo = true; location.assign('/'); }
    catch (e) { msg.textContent = e.message || tx('Não foi possível apagar. Tente de novo.'); sim.disabled = nao.disabled = false; }
  };
  dlg.showModal(); nao.focus();
});
$('apagar-nao').addEventListener('click', () => dlg.close());
// Esc does not close the dialog while delete runs: the ring stays until returning to Team.
dlg.addEventListener('cancel', (ev) => { if ($('apagar-sim').disabled) ev.preventDefault(); });

// ---- data comes in ----
function receberAgente(a, o) {
  agente = a; opcoes = o;
  for (const c of opcoes.contas) g.receber(`conta:${c.id}`, a.contas.some((x) => x.id === c.id));
  for (const c of a.contas) g.receber(`conta:${c.id}`, true);
  g.receber('personagem', a.personagem); g.receber('aprende', a.aprende === true); if (a.esteira && !g.ocupado('esteira')) { esteira.receber(a.esteira); g.receber('esteira', esteira.estado().esteira); }
  receiveOpenSource(a.openSource); receberTexto(a); pintarNome(); pintarCena(); pintarAprende(); pintarEsteira(); sozinho.receber(a); pintarContas();
  const grupos = $('cf-grupos'); if (grupos) grupos.innerHTML = (opcoes.grupos ?? []).map((x) => `<option value="${escapar(x)}">`).join('');
}
receberAgente(agente, opcoes);
const receberPerfil = (p) => { if ($('abre-modelo') && !mexeu.has('modelo')) { g.receber('modelo', modeloDe(p)); pintarModelo(); } };
if ($('abre-modelo')) { receberPerfil(null); leituras.perfil.then(receberPerfil, () => {}); }
leituras.rotinas.then(receberRotinas, () => { if (!rotinas) pintarRotinas(); });
Promise.all([leituras.pessoas, leituras.agentes]).then(([p, a]) => receberPessoas(p, a), () => { leituras.agentes.then((a) => { todos = a.agentes; }, () => {}); pintarPessoas(); });
leituras.memoria.then(pintarNotas, () => {});

// What the network brought after the stored copy redraws only its part. Text the person touched stays; and, after the first write
// made here, the opening read no longer counts.
function aplicarNovas() {
  const { agente: a, opcoes: o, rotinas: r, pessoas: p, agentes: t, perfil, memoria } = novas;
  for (const k of Object.keys(novas)) delete novas[k];
  if (memoria) pintarNotas(memoria);
  if (t) todos = t.agentes;
  if ((a || o) && !mexeu.has('agente')) try { confere(a ?? { agentes: [agente] }, o ?? opcoes); receberAgente(a?.agentes[0] ?? agente, o ?? opcoes); } catch { /* strange network response: what is on screen stays */ }
  if (r && !mexeu.has('rotina')) receberRotinas(r);
  if (p && !mexeu.has('pessoa')) receberPessoas(p, t);
  if (perfil) receberPerfil(perfil);
}
aoChegar = aplicarNovas;
aplicarNovas();
