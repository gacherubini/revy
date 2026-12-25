// The bell in sentences: each thing arriving becomes an item with the asker's face, a sentence of what happened, a line of what
// to do and a single action. `item*` functions are pure (test runs on node); `montarItem` builds the <li> in the browser.
// All outside text (request title, lead name, routine text) only enters by textContent.
import { locale, tx, txDado, txData } from './idioma.mjs';
import { PERSONAGENS } from './personagens.mjs';
import { linhasDoPedido, maiuscula } from './decidir-aprovacao.mjs';
import { prazoDoPedido, rotulosDoPedido } from './pedido-rotulos.mjs';
import { linkDaPR } from './link-pr.mjs';

const minuscula = (t) => { const x = String(t ?? ''); return x.charAt(0).toLowerCase() + x.slice(1); };
const ponto = (t) => { const x = String(t ?? '').trim(); return /[.!?…:]$/.test(x) ? x : `${x}.`; };
const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;

// ---------- who asks ----------
// Article of the name for the sentence ("A Revy quer", "pelo Desenvolvedor"). Engine ones are fixed; a plural or spaced name
// gets no article ("Vendas quer"), better than getting the gender wrong.
const ARTIGO = { revy: 'a', desenvolvedor: 'o', prospeccao: 'a' };
export function artigoDe(nome, id) {
  if (ARTIGO[id]) return ARTIGO[id];
  const n = String(nome ?? '').trim().toLowerCase();
  if (!n || /\s/.test(n) || /s$/.test(n)) return '';
  if (/(a|ção|são|dade|gem)$/.test(n)) return 'a';
  if (/(o|or|ento)$/.test(n)) return 'o';
  return '';
}
// `agentes`: { id: { nome, personagem } } from /api/agentes; without it, the id becomes name and color is Revy's.
export function agenteDe(id, agentes = {}, nome) {
  const a = agentes?.[id], n = nome || a?.nome || (!id || id === 'revy' ? tx('Revy') : maiuscula(id));
  const cor = PERSONAGENS.includes(a?.personagem) ? a.personagem : PERSONAGENS.includes(id) ? id : 'revy';
  return { nome: n, artigo: artigoDe(n, id), cor, ini: n.charAt(0).toUpperCase() };
}
export const ROTINA = Object.freeze({ nome: tx('Rotina'), artigo: 'a', cor: 'rotina', ini: '↻' });
export const pessoaDe = (nome) => { const n = maiuscula(nome || tx('Alguém')); return { nome: n, artigo: '', cor: 'pessoa', ini: n.charAt(0) }; };
// "A Revy" at sentence start; "pela Revy", "à Revy", "da Revy" in the middle.
export const sujeito = (q) => (q.artigo ? `${q.artigo === 'a' ? 'A' : 'O'} ${q.nome}` : q.nome);
const CONTRAI = { por: { a: 'pela', o: 'pelo' }, a: { a: 'à', o: 'ao' }, de: { a: 'da', o: 'do' } };
export const com = (prep, q) => (q.artigo ? `${CONTRAI[prep][q.artigo]} ${q.nome}` : `${prep} ${q.nome}`);
const pronome = (q) => (q.artigo === 'a' ? 'ela' : q.artigo === 'o' ? 'ele' : '');

// ---------- tempo ----------
export function ha(quando, agora = Date.now()) {
  const t = typeof quando === 'number' ? quando : Date.parse(quando ?? '');
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.floor((agora - t) / 60000));
  if (min < 1) return tx('agora');
  if (min < 60) return tx`há ${min} min`;
  if (min < 24 * 60) return tx`há ${Math.floor(min / 60)} h`;
  return new Date(t).toLocaleDateString(locale, { day: '2-digit', month: '2-digit' });
}
// "expires in 21 min" lights amber under 1 h; after that it is just info.
export function venceEm(expira, agora = Date.now()) {
  if (!Number.isFinite(expira)) return null;
  return { texto: prazoDoPedido(expira, agora), urgente: expira - agora <= 3600e3 };
}

// ---------- approval requests (/api/aprovacoes/pendentes) ----------
// "Você quer mandar um e-mail para ana?" -> "mandar um e-mail para ana"; an old title ("Clicar em…") only loses the capital.
const acaoDoTitulo = (t) => minuscula(txDado(String(t ?? '').trim()).replace(/^(Você quer|Do you want to) /, '').replace(/\?$/, ''));
const LONGO = /^(Conteúdo|Mensagem|Texto|Código|Conta)$/;
// Short lines become the quote ("Acme · Revisão do quadro · Horas: 3"); long ones (email body) go collapsed.
function citacaoEMais(linhas, onde) {
  const longa = ([r, v]) => v.length > 70 || LONGO.test(r);
  const curtas = linhas.filter((l) => !longa(l));
  const citacao = curtas.slice(0, 3).map(([r, v]) => (/^\d+([.,]\d+)?$/.test(v) ? `${txDado(r)}: ${v}` : txData(v))).join(' · ') || null;
  const sobra = linhas.length > curtas.slice(0, 3).length;
  const rotulo = onde === 'Gmail' ? tx('Ver o e-mail inteiro') : linhas.some(([r]) => r === 'Mensagem') ? tx('Ver a mensagem inteira') : tx('Ver os detalhes');
  return { citacao, mais: sobra ? { rotulo, linhas: linhas.map(([r, v]) => [txDado(r), txData(v)]) } : null };
}
const meta = (onde, vence) => ({ onde: txDado(onde || ''), vence });

export function itemDoPedido(a, { agentes = {}, agora = Date.now() } = {}) {
  const agente = agenteDe(a.agente, agentes), linhas = linhasDoPedido(a), valor = (r) => linhas.find(([x]) => x === r)?.[1];
  const base = { chave: `aprov-${a.id}`, tipo: 'pedido', pedido: a, quem: agente, criado: a.criado, expira: a.expira, ...meta(a.onde, venceEm(a.expira, agora)) };
  if (a.tipo === 'review') {
    const rv = a.review ?? {}, numero = Number.isInteger(rv.numero) ? rv.numero : /#(\d+)/.exec(String(a.titulo ?? ''))?.[1];
    const autor = /^#\d+ de (.+)$/.exec(valor('PR') ?? '')?.[1];
    const n = Array.isArray(rv.comentarios) ? rv.comentarios.length : Number(valor('Comentários')) || 0;
    const explica = typeof rv.explicacao === 'string' && rv.explicacao.trim() ? rv.explicacao.trim() : null;
    return { ...base, autor, numero,
      titulo: tx`${sujeito(agente)} revisou a PR${numero ? ` #${numero}` : ''}${autor ? tx` de ${autor}` : ''}${n ? tx` e achou ${plural(n, tx('ponto'), tx('pontos'))}` : ''}.`,
      fazer: tx('Leia a review e escolha o que mandar ao GitHub.'), citacao: explica, mais: null,
      pri: { rotulo: tx('Ver review'), acao: 'review' }, sec: null, github: linkDaPR(rv.slug, rv.numero) };
  }
  if (a.tipo === 'merge' || a.tipo === 'tests') {
    // The title of the pull request was written by a stranger: it stays on the quote line, between its quotes.
    const { numero, slug } = a.pr ?? {}, { sim, nao } = rotulosDoPedido(a);
    return { ...base, titulo: a.tipo === 'merge' ? tx`PR #${numero} está pronta para juntar.` : tx`PR #${numero}: os testes esperam você liberar.`,
      fazer: '', citacao: valor('Título') ?? null, mais: { rotulo: tx('Ver os detalhes'), linhas: linhas.map(([r, v]) => [txDado(r), v]) },
      pri: { rotulo: sim, acao: 'aceitar' }, sec: { rotulo: nao, acao: 'recusar' }, github: linkDaPR(slug, numero),
      feito: { aceitar: a.tipo === 'merge' ? tx('PR juntada.') : tx('Testes liberados.'), recusar: tx('Ficou como estava.') } };
  }
  if (a.tipo === 'liberar') {
    const nome = valor('Rotina') ?? tx('sem nome'), acao = txDado(valor('Ação que ficou de fora') ?? ''), crua = !acao || /^[\w-]+$/.test(acao.replace(/__/g, '_')) && /_/.test(acao);
    return { ...base, quem: ROTINA,
      titulo: crua ? tx`A rotina ${nome} pulou uma ação: falta a sua permissão.` : tx`A rotina ${nome} não pôde ${acao}: falta a sua permissão.`,
      fazer: crua ? tx('Libere para ela fazer isso daqui para frente.') : tx`Libere para ela ${acao} daqui para frente.`, citacao: null, mais: null,
      pri: { rotulo: tx('Liberar'), acao: 'aceitar' }, sec: { rotulo: tx('Agora não'), acao: 'recusar' },
      feito: { aceitar: tx('Liberado. Na próxima vez ela faz.'), recusar: tx('Ficou como estava.') } };
  }
  if (a.tipo === 'atrasados') {
    const nome = valor('Rotina') ?? tx('sem nome'), n = Number(valor('Itens que já esperavam')) || 0;
    return { ...base, quem: ROTINA,
      titulo: tx`A rotina ${nome} começou e achou ${plural(n, tx('item'), tx('itens'))} de antes dela.`,
      fazer: n === 1 ? tx('Quer que ela cuide desse também?') : tx('Quer que ela cuide desses também?'), citacao: null, mais: null,
      pri: { rotulo: n === 1 ? tx('Fazer esse também') : tx`Fazer os ${n}`, acao: 'aceitar' }, sec: { rotulo: tx('Só os novos'), acao: 'recusar' },
      feito: { aceitar: n === 1 ? tx('Combinado. Ela faz esse também.') : tx`Combinado. Ela faz os ${n}.`, recusar: tx('Combinado. Só os novos.') } };
  }
  const acao = acaoDoTitulo(a.titulo), { citacao, mais } = citacaoEMais(linhas, a.onde);
  const pessoa = a.aprovador ? pessoaDe(a.pessoaNome || a.pessoa) : null;
  const titulo = pessoa ? tx`${pessoa.nome} pediu ${com('a', agente)} para ${acao}.` : tx`${sujeito(agente)} quer ${acao}.`;
  const fazer = pessoa ? tx`Aprove se estiver certo. ${pessoa.nome} fica sabendo.`
    : a.caminho === 'telegram' ? tx('Aprove aqui ou responda sim no Telegram.')
    : a.caminho === 'whatsapp' ? tx('Aprove aqui ou responda sim no WhatsApp.')
    : a.caminho === 'painel' ? tx('Decidir abre a conversa, onde o pedido continua.')
    : a.caminho === 'claude-code' ? tx('O Claude está esperando a sua resposta.')
    : tx('Confira e aprove se estiver certo.');
  const segue = a.caminho === 'telegram' ? tx` ${sujeito(agente)} continua pelo Telegram.` : a.caminho === 'whatsapp' ? tx` ${sujeito(agente)} continua por lá.` : pessoa ? tx` ${pessoa.nome} fica sabendo.` : '';
  return { ...base, quem: pessoa ?? agente, titulo: ponto(titulo), fazer, citacao, mais,
    pri: { rotulo: tx('Aprovar'), acao: 'aceitar' }, sec: { rotulo: tx('Recusar'), acao: 'recusar' },
    feito: { aceitar: tx`Aprovado.${segue}`, recusar: tx`Recusado.${pessoa ? segue : ''}` } };
}

// ---------- Prospecting ----------
const FAZ_DO_AVISO = {
  respondeu: () => [tx('Leia a resposta e siga a conversa com o lead.'), tx('Ver o lead')],
  esperando: (q) => [tx`${sujeito(q)} passou esse lead para você responder.`, tx('Ver o lead')],
  desistiu: () => [tx('Responda você ao lead.'), tx('Ver o lead')],
  'nao-enviado': () => [tx('Veja o lead e decida se manda você.'), tx('Ver o lead')],
  'sem-print': () => [tx('Sem o print, a prévia não sai.'), tx('Ver o lead')],
  desconectado: () => [tx('Nenhuma mensagem sai até você ler o QR de novo.'), tx('Conectar de novo')],
};
export function itemDoAvisoDeProspeccao(a, { agentes = {}, agora = Date.now() } = {}) {
  const quem = agenteDe(a.agente, agentes, a.nomeDoAgente), [fazer, rotulo] = (FAZ_DO_AVISO[a.tipo] ?? (() => ['', tx('Abrir')]))(quem);
  return { chave: `prosp-aviso-${a.id}`, tipo: 'prosp-aviso', aviso: a, quem, titulo: ponto(a.texto), fazer, citacao: null, mais: null,
    pri: linkSeguro(a.link) ? { rotulo, acao: 'link', href: linkSeguro(a.link) } : null, sec: null, dispensa: true,
    onde: ha(a.atualizado ?? a.criado, agora), vence: null, criado: Date.parse(a.criado ?? '') || 0 };
}
// Card waiting for the owner (GET /api/esteira/esperando): open question, plan to approve, PR ready (with or without comment) and
// stuck card. Comes from the card state, so leaves by itself when the question is answered, plan approved, PR goes to main
// or closes, card resumes or is cancelled. A card the owner stopped (`parado`) does not enter: they stopped it. Check
// stays in "For your information", by the agent notice. Applies to any pipeline agent: the face comes from the registry.
const DO_CARD = {
  pergunta: (c) => [tx`Tem uma pergunta: ${c.titulo}`, tx('Responda na conversa do card.')],
  aprovar: (c) => [tx`Plano pronto para aprovar: ${c.titulo}`, c.comTela === true ? tx('Leia o plano, veja a tela e aprove na conversa.') : tx('Leia o plano e aprove na conversa.')],
  'pr-pronta': (c) => [tx`PR pronta: ${c.titulo}`, tx('Revise e mande para a main na conversa do card.')],
  comentario: (c) => [tx`Comentário na PR: ${c.titulo}`, tx('Alguém comentou na PR. Veja na conversa do card.')],
  travou: (c) => [tx`Travou: ${c.titulo}`, tx('Veja o motivo na conversa do card e retome.')],
};
// A task born in chat (`link`) opens with its popup: what to do is there, not in a card conversation.
const NA_TAREFA = {
  pergunta: () => tx('Responda na tarefa.'), aprovar: (c) => (c.comTela === true ? tx('Leia o plano, veja a tela e aprove.') : tx('Leia o plano e aprove.')),
  'pr-pronta': () => tx('Revise e mande para a main.'), comentario: () => tx('Veja o que comentaram.'), travou: () => tx('Veja o motivo e retome.'),
};
export const CARD_NO_SINO = Object.freeze(Object.keys(DO_CARD));
export const cardNoSino = (c) => Boolean(c) && CARD_NO_SINO.includes(c.tipo) && !(c.tipo === 'travou' && c.parado === true);
export function itemDoCardEsperando(c, { agentes = {}, agora = Date.now() } = {}) {
  const rosto = agenteDe(c.agente, agentes), quem = { ...rosto, foto: `/personagens/${rosto.cor}-rosto.png` };
  const link = linkSeguro(c.link), [titulo, naConversa] = DO_CARD[c.tipo](c), fazer = link ? NA_TAREFA[c.tipo](c) : naConversa, criado = Date.parse(c.atualizado ?? '') || 0, quando = ha(c.atualizado, agora);
  const conversa = typeof c.conversa === 'string' && /^[0-9a-f-]{8,64}$/i.test(c.conversa) ? c.conversa : null;
  return { chave: `card-${c.numero}-${c.tipo}`, tipo: 'card', quem, titulo: ponto(titulo), fazer, citacao: null, mais: null,
    pri: { rotulo: link ? tx('Abrir a tarefa') : tx('Abrir conversa'), acao: 'link', href: link ?? (conversa ? `/conversa?abrir=${encodeURIComponent(conversa)}` : '/conversa') }, sec: null,
    onde: quando ? `${quem.nome} · ${quando}` : quem.nome, vence: null, criado, card: { numero: c.numero, atualizado: c.atualizado ?? null } };
}
// Server link: only this dashboard's path ("/prospeccao?…"), never another site nor javascript:.
export const linkSeguro = (l) => (typeof l === 'string' && /^\/(?!\/)/.test(l) && !/[\s\\]/.test(l) ? l : null);

const TIPO_DE_ENVIO = { abertura: [tx('primeira mensagem'), tx('primeiras mensagens')], lembrete: [tx('lembrete'), tx('lembretes')], 'follow-up': [tx('retomada'), tx('retomadas')], segunda: [tx('segunda mensagem'), tx('segundas mensagens')], resposta: [tx('resposta'), tx('respostas')] };
export const tipoDoEnvio = (t, n = 1) => (TIPO_DE_ENVIO[t] ?? [tx('mensagem'), tx('mensagens')])[n === 1 ? 0 : 1];
// All rehearsal messages of an agent become one item; the popup lists one by one.
export function itemDosEnvios(lista, { agentes = {}, agora = Date.now() } = {}) {
  const p0 = lista[0], quem = agenteDe(p0.agente, agentes, p0.nomeDoAgente), n = lista.length, porTipo = new Map();
  for (const p of lista) { const t = p.envio?.tipo; if (!porTipo.has(t)) porTipo.set(t, []); porTipo.get(t).push(p); }
  const citacao = [...porTipo].map(([t, ps]) => `${ps.length} ${tipoDoEnvio(t, ps.length)}${ps.length === 1 && ps[0].envio?.nomeExibicao ? tx` para ${ps[0].envio.nomeExibicao}` : ''}`).join(' · ');
  const criado = Math.min(...lista.map((p) => Date.parse(p.criada ?? '') || agora));
  return { chave: `prosp-envios-${p0.agente}`, tipo: 'envios', quem, criado,
    titulo: tx`${sujeito(quem)} escreveu ${plural(n, tx('mensagem'), tx('mensagens'))} e espera seu ok.`, fazer: tx('Confira os textos. Só sai o que você marcar.'), citacao, mais: null,
    pri: { rotulo: n === 1 ? tx('Revisar mensagem') : tx('Revisar mensagens'), acao: 'envios' }, sec: null, onde: ha(criado, agora), vence: null,
    mensagens: lista.map((p) => ({ id: p.id, para: p.envio?.nomeExibicao || tx('Lead sem nome'), tipo: tipoDoEnvio(p.envio?.tipo) + (p.envio?.comImagem ? tx(', com a prévia') : ''), texto: p.envio?.texto ?? '' })) };
}
const TEXTO_DE = { abertura: tx('a primeira mensagem'), lembrete: tx('o lembrete'), 'follow-up': tx('a retomada'), 'follow-up-print': tx('a retomada de quem viu o print'), roteiro: tx('o roteiro'), negociacao: tx('a negociação'), rotina: tx('a rotina da conversa'), 'pos-venda': tx('o pós-venda'), apresentacao: tx('a apresentação'), argumentos: tx('os argumentos'), passagem: tx('a passagem do lead para você') };
// Text, niche and template are decided in the agent's chat: here the notice and link. pix and call (and new types) are decided here.
export function itemDaPendenciaDeProspeccao(p, { agentes = {}, agora = Date.now() } = {}) {
  const quem = agenteDe(p.agente, agentes, p.nomeDoAgente), criado = Date.parse(p.criada ?? '') || 0, ele = pronome(quem);
  const base = { chave: `prosp-${p.id}`, quem, criado, citacao: null, mais: null, onde: ha(criado, agora), vence: null, pendencia: p };
  if (p.tipo === 'nicho' || p.tipo === 'texto' || p.tipo === 'molde') {
    const titulo = p.tipo === 'nicho'
      ? (p.nicho?.nome ? tx`${sujeito(quem)} propôs um nicho novo: ${p.nicho.nome}.` : ponto(p.aviso || tx`${sujeito(quem)} propôs um nicho novo`))
      : p.tipo === 'molde'
      ? (p.molde?.nome ? tx`${sujeito(quem)} propôs ${p.molde.atualizar ? tx('uma mudança no molde de prévia') : tx('um molde de prévia novo')}: ${p.molde.nome}.` : ponto(p.aviso || tx`${sujeito(quem)} propôs um molde de prévia`))
      : tx`${sujeito(quem)} propôs um texto novo para ${TEXTO_DE[p.texto?.chave] ?? (p.texto?.chave ? tx`o texto “${p.texto.chave}”` : tx('uma mensagem'))}.`;
    return { ...base, tipo: 'prosp-proposta', titulo, fazer: p.tipo === 'molde' ? tx`Veja a prévia e decida na conversa${ele ? tx` com ${ele}` : ''}.` : tx`Aprove ou ajuste na conversa${ele ? tx` com ${ele}` : ''}.`,
      pri: { rotulo: tx('Abrir conversa'), acao: 'link', href: linkSeguro(p.link) ?? `/conversa?agente=${encodeURIComponent(p.agente)}` }, sec: null };
  }
  const titulo = p.tipo === 'pix' ? tx`${sujeito(quem)} pede seu ok para um pagamento por PIX.` : p.tipo === 'call' ? tx`${sujeito(quem)} pede seu ok para marcar uma call.` : tx`${sujeito(quem)} pede seu ok.`;
  return { ...base, tipo: 'prosp-pendencia', titulo, fazer: tx('Aprove ou recuse.'),
    pri: { rotulo: tx('Aprovar'), acao: 'aprovar' }, sec: { rotulo: tx('Recusar'), acao: 'recusar' }, feito: { aprovar: tx('Aprovado.'), recusar: tx('Recusado.') } };
}

// ---------- pending setup (/api/configuracoes) ----------
// Only the owner gets it. Vanishes when required ones are ready; dismissed, returns on next login (the version is the session).
const NOME_DO_PASSO = { claude: tx('o Claude'), deepseek: tx('o OpenCode'), composio: tx('a Composio'), github: tx('o GitHub') };
const emLista = (l) => (l.length < 2 ? l.join('') : tx`${l.slice(0, -1).join(', ')} e ${l.at(-1)}`);
export function itemDaConfiguracao({ prontos, total, faltam, sessao }) {
  const nomes = faltam.map((k) => NOME_DO_PASSO[k] ?? k);
  return { chave: 'configuracao', tipo: 'configuracao', config: { sessao }, quem: agenteDe('revy'),
    titulo: tx`Termine a configuração · ${prontos} de ${total} prontos`,
    fazer: tx`${nomes.length === 1 ? tx('Falta ligar') : tx('Faltam')} ${emLista(nomes)}. Leva poucos minutos, um passo por vez.`,
    citacao: null, mais: null, pri: { rotulo: tx('Continuar'), acao: 'link', href: `/configuracoes?passo=${encodeURIComponent(faltam[0])}` }, sec: null, onde: '', vence: null, criado: 0 };
}

// ---------- "Needs you" order ----------
// What expires within 1 h comes first (expiring earlier, earlier); then lead and Prospecting, review, routines and the rest.
const CLASSE = { 'prosp-aviso': 1, envios: 2, 'prosp-proposta': 3, 'prosp-pendencia': 3 };
const classeDe = (m) => (m.vence?.urgente ? 0 : CLASSE[m.tipo] ?? (m.pedido?.tipo === 'review' ? 4 : m.quem === ROTINA ? 5 : 4));
export const ordenar = (itens) => [...itens].sort((a, b) => classeDe(a) - classeDe(b) || (a.expira ?? Infinity) - (b.expira ?? Infinity) || (b.criado ?? 0) - (a.criado ?? 0));

// ---------- For your information (/api/avisos) ----------
// Command line, file path and .env are not for notice readers: they leave the text.
const TECNICO = /(\.mjs\b|\.env\b|--env-file|^\s*(node|npm|sudo|ssh|cd)\s)/i;
const mesmoTexto = (a, b) => String(a).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === String(b).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
// Agent notice (type `agente`, ops/operacao/aviso-de-agente.mjs): its face and name; earlier notices of the same conversation
// (`antes`) stay on one line, and the button opens the conversation or card.
export function itemDoAviso(a, { novo = false, agentes = {} } = {}) {
  const hora = new Date(a.quando).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
  let titulo, linhas = String(a.texto ?? '').split('\n').filter((l) => l.trim() && !TECNICO.test(l));
  if (a.tipo === 'agente') {
    const rosto = agenteDe(a.agente, agentes), quem = { ...rosto, foto: `/personagens/${rosto.cor}-rosto.png` }, antes = Array.isArray(a.antes) ? a.antes.filter((t) => typeof t === 'string' && t.trim()) : [];
    const texto = linhas.join('\n'), longo = texto.length > 180;
    // The card title is already in the item title: "Before:" says only each event's type, oldest to newest.
    // A notice written before `rotulo` brings the whole title ("Travou: Botão"): the part before the colon stays.
    const tipos = antes.map((t) => t.split(': ')[0].trim()).reverse().filter((t, i, l) => t && t !== l[i - 1]);
    const fazer = [tipos.length ? tx`Antes: ${tipos.join(' · ')}.` : '', longo ? `${texto.slice(0, 160).trimEnd()}…` : texto].filter(Boolean).join('\n');
    const link = linkSeguro(a.link);
    return { chave: `aviso-${a.id}`, tipo: 'aviso', quem, titulo: ponto(maiuscula(a.titulo)), fazer, citacao: null, mais: longo ? { rotulo: tx('Ver tudo'), texto } : null,
      pri: link ? { rotulo: /^\/prospeccao/.test(link) ? tx('Ver no Quadro') : /[?&](popup|tarefa)=\d/.test(link) ? tx('Abrir a tarefa') : tx('Abrir conversa'), acao: 'link', href: link } : null, sec: null, onde: `${quem.nome} · ${hora}`, vence: null, novo, falhou: false };
  }
  if (a.tipo === 'rotina') titulo = tx`A rotina ${a.titulo} terminou.`;
  else if (a.tipo === 'lembrete') titulo = linhas.length === 1 && linhas[0].length <= 140 && /^(?:lembrete|reminder)/i.test(linhas[0]) ? ponto(linhas.shift()) : tx`Lembrete: ${ponto(minuscula(a.titulo))}`;
  else titulo = ponto(maiuscula(a.titulo));
  if (linhas.length && mesmoTexto(linhas[0], a.titulo)) linhas.shift();
  const texto = linhas.join('\n'), longo = texto.length > 180;
  return { chave: `aviso-${a.id}`, tipo: 'aviso', quem: a.tipo === 'rotina' ? ROTINA : agenteDe('revy'), titulo, fazer: longo ? `${texto.slice(0, 160).trimEnd()}…` : texto,
    citacao: null, mais: longo ? { rotulo: tx('Ver tudo'), texto } : null, pri: linkSeguro(a.link) ? { rotulo: tx('Abrir conversa'), acao: 'link', href: linkSeguro(a.link) } : null, sec: null, onde: hora, vence: null, novo, falhou: a.tipo === 'alerta' };
}
export const itemDaColheita = (resumo) => ({ chave: 'colheita', tipo: 'colheita', quem: agenteDe('revy'), titulo: tx('A colheita da semana está pronta.'), fazer: resumo || '',
  citacao: null, mais: null, pri: null, sec: { rotulo: tx('Ver colheita'), acao: 'colheita' }, onde: '', vence: null });

// ---------- queue proposals (/api/fila) ----------
// `tipo` and `resumo` come from fila-modelo (tipoDe, resumoDaProposta), which node does not reach by the same path as the browser.
export function itemDaProposta(p, { tipo, resumo, multi = false, agentes = {}, agora = Date.now() }) {
  const coleta = p.pessoa === 'coleta', agente = Object.hasOwn(agentes ?? {}, p.pessoa) || p.pessoa === 'revy';
  const quem = coleta ? { ...ROTINA, nome: tx('Coleta') } : agenteDe(agente ? p.pessoa : 'revy', agentes);
  const de = multi && !coleta && !agente && p.pessoa ? tx`pedido de ${maiuscula(p.pessoa)}` : '';
  const criado = Date.parse(p.criadaEm ?? '') || Number(p.criado) || 0;
  const base = { chave: `fila-${p.id}`, tipo: 'fila', quem, citacao: null, criado, onde: [de, ha(criado, agora)].filter(Boolean).join(' · '), vence: null,
    sec: { rotulo: tx('Recusar'), acao: 'recusar' } };
  const arquivo = resumo.titulo;
  if (tipo === 'linha') return { ...base, titulo: coleta ? tx('A coleta achou isto para a memória.') : tx`${sujeito(quem)} quer guardar isto na memória.`, citacao: resumo.titulo,
    fazer: p.existentes?.length ? tx('Já existe algo parecido: confira antes de guardar.') : tx('Guarde se estiver certo.'), pri: { rotulo: tx('Guardar'), acao: 'aprovar' }, sec: { rotulo: tx('Não guardar'), acao: 'recusar' } };
  if (tipo === 'cron') {
    const dispara = Array.isArray(p.evento) ? p.evento.find(([r]) => r === 'Dispara')?.[1] : null;
    const quando = !dispara && p.quandoTexto ? `, ${minuscula(p.quandoTexto)}` : '';
    const fazer = dispara ? tx`Dispara: ${dispara}` : p.executorTipo === 'claude-code' ? '' : p.acoes?.length ? tx`Pode ${plural(p.acoes.length, tx('ação'), tx('ações'))} com efeito sem perguntar.` : tx('Só lê, não mexe em nada.');
    return { ...base, titulo: tx`Rotina nova para aprovar: ${p.nome || tx('sem nome')}${quando}.`, fazer, citacao: p.pedido || null, pri: { rotulo: tx('Criar rotina'), acao: 'aprovar' } };
  }
  if (tipo === 'skill') return { ...base, titulo: tx`Skill nova para aprovar: ${p.nome}.`, fazer: p.quando ? tx`Usa quando ${minuscula(p.quando)}` : '', pri: { rotulo: tx('Criar skill'), acao: 'aprovar' } };
  if (tipo === 'edicao') return { ...base, titulo: tx`${sujeito(quem)} quer mudar ${arquivo}.`, fazer: p.mudou ? tx('O arquivo mudou depois desta proposta. Recuse e peça de novo.') : tx('Veja o que muda antes de aplicar.'), pri: { rotulo: tx('Aplicar'), acao: 'aprovar' } };
  if (tipo === 'arquivo') return { ...base, titulo: tx`${sujeito(quem)} quer guardar o anexo ${arquivo} no projeto.`, fazer: '', pri: { rotulo: tx('Guardar'), acao: 'aprovar' } };
  if (tipo === 'script') return { ...base, titulo: tx`${sujeito(quem)} quer um script novo: ${arquivo}.`, fazer: tx('Leia o código antes de aprovar.'), pri: { rotulo: tx('Aprovar'), acao: 'aprovar' } };
  if (tipo === 'arquivar') return { ...base, titulo: tx`Arquivar ${arquivo}${p.mudouEm ? tx`, sem mudança desde ${p.mudouEm}` : ''}.`, fazer: tx('Só move o arquivo. Ele continua no git e pode voltar.'), pri: { rotulo: tx('Arquivar'), acao: 'aprovar' }, sec: { rotulo: tx('Manter'), acao: 'recusar' } };
  return { ...base, titulo: ponto(resumo.titulo), fazer: '', pri: { rotulo: tx('Aprovar'), acao: 'aprovar' } };
}

// ---------- the <li> ----------
// `acoes`: { pri(model, button), sec(model, button), dispensar(model, button), mais: Node | () => void } — each optional.
export function montarItem(m, acoes = {}) {
  const el = (tag, texto, classe) => { const n = document.createElement(tag); if (texto !== undefined && texto !== null) n.textContent = texto; if (classe) n.className = classe; return n; };
  const li = el('li', undefined, `notif-item${m.novo ? ' novo' : ''}${m.falhou ? ' falhou' : ''}`); li.dataset.chave = m.chave;
  const rosto = el('span', m.quem.foto ? undefined : m.quem.ini, `notif-rosto cor-${m.quem.cor}${m.quem.foto ? ' com-foto' : ''}`); rosto.setAttribute('aria-hidden', 'true');
  // The character face (agent notice); color and initial stay below if the image does not come.
  if (m.quem.foto) { const img = el('img'); img.src = m.quem.foto; img.alt = ''; img.width = 32; img.height = 32; img.addEventListener('error', () => { img.remove(); rosto.textContent = m.quem.ini; rosto.classList.remove('com-foto'); }); rosto.append(img); }
  li.append(rosto, el('p', m.titulo, 'notif-titulo'));
  if (m.fazer) li.append(el('p', m.fazer, 'notif-fazer'));
  if (m.citacao) li.append(el('p', m.citacao, 'notif-citacao'));
  if (m.feitoTexto) { li.classList.add('resolvido'); li.append(el('p', m.feitoTexto, 'notif-feito')); return li; }
  if (m.mais || acoes.mais) {
    const rotulo = m.mais?.rotulo ?? tx('Ver os detalhes');
    if (typeof acoes.mais === 'function') { const b = el('button', rotulo, 'notif-mais-botao'); b.type = 'button'; b.addEventListener('click', () => acoes.mais(b)); li.append(b); }
    else {
      const d = el('details', undefined, 'notif-mais'); d.append(el('summary', rotulo));
      if (acoes.mais instanceof Node) d.append(acoes.mais);
      else if (m.mais.linhas) { const dl = el('dl'); for (const [r, v] of m.mais.linhas) dl.append(el('dt', r), el('dd', v)); d.append(dl); }
      else d.append(el('p', m.mais.texto, 'notif-mais-texto'));
      li.append(d);
    }
  }
  const pe = el('div', undefined, 'notif-pe');
  if (m.pri) {
    const b = m.pri.acao === 'link' ? el('a', m.pri.rotulo, 'notif-pri') : el('button', m.pri.rotulo, 'notif-pri');
    if (m.pri.acao === 'link') b.href = m.pri.href; else { b.type = 'button'; b.addEventListener('click', () => acoes.pri?.(m, b)); }
    b.dataset.acao = m.pri.acao; pe.append(b);
  }
  // The PR link on GitHub (only what linkDaPR built from repository and number): discreet text, opens in another tab.
  if (m.github) { const a = el('a', tx('Abrir no GitHub'), 'notif-link'); a.href = m.github; a.target = '_blank'; a.rel = 'noopener noreferrer'; pe.append(a); }
  if (m.sec) { const b = el('button', m.sec.rotulo, 'notif-sec'); b.type = 'button'; b.dataset.acao = m.sec.acao; b.addEventListener('click', () => acoes.sec?.(m, b)); pe.append(b); }
  const retorno = el('span', undefined, 'notif-retorno'); retorno.setAttribute('role', 'status'); pe.append(retorno);
  if (m.onde || m.vence) {
    const meta = el('span', m.onde || undefined, 'notif-meta');
    if (m.vence) { if (m.onde) meta.append(' · '); meta.append(el('span', m.vence.texto, m.vence.urgente ? 'urgente' : undefined)); }
    pe.append(meta);
  }
  li.append(pe);
  // The × only hides from the bell (notificacoes.js decides who gets one); deciding stays where the item lives.
  if (acoes.dispensar) {
    const x = el('button', '×', 'notif-dispensar'); x.type = 'button'; x.setAttribute('aria-label', tx('Dispensar')); x.title = tx('Tirar do sino');
    x.addEventListener('click', () => acoes.dispensar?.(m, x)); li.append(x);
  }
  return li;
}
