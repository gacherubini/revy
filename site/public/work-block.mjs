// The chat work block (mockup approved on 19 Dec 2026, variant B "by task"): the agent working, with its face
// breathing and the sentence of the moment; inside, steps grouped by what it is doing. Here only the calculation, without
// `document`: conversation.js draws. Applies to every agent and every model: nothing here looks at an agent name.
//
// The agent's short speeches between steps (the `texto` events: "Running tests of what changed.", "Reviewing the code.")
// become group titles and the following steps go into it. A short speech closing a group ("Tests passed.") becomes its
// badge. Without any speech, the block is the usual simple list.
import { tx, txDado } from './language.mjs';
import { fraseDoPasso, passoNaLista } from './card.mjs';
import { rotuloDaEtapa } from './pipeline-conversation.mjs';
import { resumirComando } from './command-summary.mjs';
import { falhou } from './steps.mjs';
import { detalheVisivel } from './preferences.mjs';

// Short speech: a single line, up to 160 letters (the same ruler as the chat's short bubble). Longer text is the agent explaining: stays
// as text inside the group.
export const MAX_FALA = 160;
export const ehFala = (t) => typeof t === 'string' && t.trim().length > 0 && t.trim().length <= MAX_FALA && !t.trim().includes('\n');
const semPonto = (t) => t.trim().replace(/[.…:;,!]+$/, '');
const ehFerramenta = (p) => Boolean(p) && !p.texto && !p.divisor && !p.comentario && !p.reinicio;
// A result that did not work ("A test failed. Went back to fix it.") does not take the green badge.
const RUIM = /\b(falhou|falharam|erro|erros|problemas?|não consegui|travou|recusou)\b/i;
export const resultadoBom = (t) => !RUIM.test(String(t ?? ''));

const contar = (n, um, varios) => (n === 1 ? `1 ${um}` : `${n} ${varios}`);
export const textoDosPassos = (n) => contar(n, tx('passo'), tx('passos'));
export const textoDasFalhas = (n) => (n ? contar(n, tx('falhou'), tx('falharam')) : '');

// `passos`: the turn list (steps.mjs), in order, with each one's `decisao` (steps.mjs, comDecisao): a step waiting
// for the owner's "yes" (or that they refused) does not count as failure. `fim`: the turn ended. `resposta`: the stored reply text; the last
// steps text that is itself leaves, so it does not appear twice (in the badge and bubble).
// Returns { etapa, simples, grupos }: `etapa` is the pipeline stage name (the first divider), `simples` says there is no
// speech at all (the list goes without groups) and each group has { titulo, tipo, itens, passos, falhas, resultado, resultadoBom, atual }.
// The group without speech before ("Starting") has `titulo` null; `tipo` 'etapa' is a second stage in the same turn.
export function montarBloco(passos, { fim = false, resposta = '' } = {}) {
  let lista = (Array.isArray(passos) ? passos : []).filter(Boolean);
  const ultimo = lista.at(-1), fala = String(resposta ?? '').trim();
  if (fim && ultimo?.texto && fala && fala.startsWith(ultimo.texto.trim())) lista = lista.slice(0, -1);
  // The pipeline stage is that of the last divider. With a single stage at the start, it goes on top of the block ("Check · ..."); with
  // two or more in the same turn, each opens a group with its name.
  const nomeDa = (p) => (p.etapa ? rotuloDaEtapa(p.etapa) : String(p.rotulo ?? '').replace(/^Começou a etapa /, ''));
  const divisores = lista.filter((p) => p.divisor);
  const etapa = divisores.length ? nomeDa(divisores.at(-1)) : null;
  const soNoTopo = divisores.length === 1 && lista[0].divisor;
  const grupos = [], novo = (titulo = null, tipo = null) => ({ titulo, tipo, itens: [], passos: 0, falhas: 0, resultado: null, resultadoBom: true });
  let g = novo();
  const fechar = () => { if (g.itens.length || g.titulo || g.resultado) grupos.push(g); };
  lista.forEach((p, i) => {
    if (p.divisor) {
      if (soNoTopo) return;
      fechar(); g = novo(nomeDa(p), 'etapa'); return;
    }
    if (p.texto && ehFala(p.texto)) {
      // A group closes on the speech coming after steps and before another speech (or at the turn's end). Live, the last speech is what
      // it started now: title.
      const prox = lista.slice(i + 1).find((x) => !x.comentario && !x.reinicio);
      const fecha = g.passos > 0 && !g.resultado && (prox ? Boolean(prox.divisor || (prox.texto && ehFala(prox.texto))) : fim);
      if (fecha) { g.resultado = semPonto(p.texto); g.resultadoBom = resultadoBom(p.texto); return; }
      fechar(); g = novo(semPonto(p.texto), 'fala'); return;
    }
    g.itens.push(p);
    if (ehFerramenta(p)) { g.passos++; if (falhou(p)) g.falhas++; }
  });
  fechar();
  const simples = !grupos.some((x) => x.titulo);
  return { etapa, simples, grupos: grupos.map((x, i) => ({ ...x, atual: !fim && i === grupos.length - 1 })) };
}

// The count in the group title: "6 steps"; the current group still without a step is "thinking"; a done one without step, nothing.
export const contaDoGrupo = (g) => (g.passos ? textoDosPassos(g.passos) : g.atual ? tx('pensando') : '');

// The step as the person reads it: the shell command becomes a human sentence ("Running tests · 3 files", command-summary.mjs) and the
// whole command goes in `comando`, for the line's "see command". The Trace reads the raw steps and keeps the whole command.
export function passoDeGente(p) {
  const q = passoNaLista(p);
  if (!q || q.texto || q.divisor || q.comentario || q.reinicio || fraseDoPasso(q.rotulo) !== 'Rodando um comando' || typeof q.detalhe !== 'string' || !q.detalhe.trim()) return q;
  const r = resumirComando(q.detalhe);
  // `gente`: the detail is a sentence ("3 files", "Python"); on an unrecognized command it is the command itself, and stays monospace.
  return { ...q, rotulo: r.frase, detalhe: r.detalhe, comando: q.detalhe, ...(r.frase !== 'Rodando um comando' && { gente: true }) };
}

// The live sentence at the block top and its detail (the file, search, command summary), beside. `tecnico`: the person's preference.
export function fraseViva(passos, { parcial = '', tecnico } = {}) {
  const lista = (Array.isArray(passos) ? passos : []).filter((p) => p && !p.comentario && !p.reinicio);
  const rodando = lista.findLast((p) => ehFerramenta(p) && p.ok === undefined);
  if (rodando?.decisao) return { frase: tx('Esperando seu sim…'), detalhe: '' };
  if (rodando && !rodando.modelo) { const p = passoDeGente(rodando); return { frase: `${txDado(p.comando ? p.rotulo : fraseDoPasso(p.rotulo))}…`, detalhe: detalheVisivel(p, tecnico), ...(p.gente && { gente: true }) }; }
  if (String(parcial ?? '').trim()) return { frase: tx('Escrevendo a resposta…'), detalhe: '' };
  const ultimo = lista.findLast((p) => !p.divisor);
  if (ultimo?.texto && ehFala(ultimo.texto)) return { frase: `${semPonto(txDado(ultimo.texto))}…`, detalhe: '' };
  if (ultimo && ehFerramenta(ultimo) && ultimo.decisao?.estado === 'esperando') return { frase: tx('Esperando seu sim…'), detalhe: '' };
  if (ultimo && ehFerramenta(ultimo) && falhou(ultimo)) return { frase: tx('Um passo falhou; vendo o que fazer…'), detalhe: '' };
  return { frase: tx('Pensando…'), detalhe: '' };
}

// Step icons (24px line, no fill), by the step sentence. Only constants: they enter by innerHTML.
export const ICONES = Object.freeze({
  arq: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M9 13h6M9 17h4',
  busca: 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14zM20 20l-4.2-4.2',
  plano: 'M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01',
  edit: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  term: 'M4 5h16v14H4zM8 10l2.5 2L8 14M13 15h3',
  nav: 'M3 5h18v14H3zM3 9h18M6 7h.01M9 7h.01',
  web: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18',
  pag: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  agenda: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  email: 'M3 6h18v12H3zM3 7l9 6 9-6',
  nota: 'M6 3h12v18l-6-4-6 4z',
  pin: 'M12 21s7-6.3 7-12a7 7 0 1 0-14 0c0 5.7 7 12 7 12zM12 7a2 2 0 1 0 0 4a2 2 0 1 0 0-4z',
  rasc: 'M14 4l6 6M4 20l1-5L15 5l4 4L9 19zM13 20h7',
  pensar: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z',
  erro: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM9 9l6 6M15 9l-6 6',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  ponto: 'M12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5z',
  aviso: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  chev: 'M9 6l6 6-6 6',
  // The step an approval request held (steps.mjs, decisaoDoPasso): the clock while waiting, the dash if not done.
  relogio: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.5V12l3 2',
  barrado: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM8 12h8',
  // The dashboard restarted midway through the turn (resume-chat.mjs): the return, not a step.
  reinicio: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5',
});
const POR_FRASE = {
  'Lendo arquivos': 'arq', 'Gerando o arquivo': 'arq', 'Editando arquivos': 'edit', 'Procurando nos arquivos': 'busca',
  'Rodando um comando': 'term', 'Lendo a saída de um comando': 'term', 'Acompanhando um comando': 'term', 'Parando um comando': 'term',
  'Usando o navegador': 'nav', 'Pesquisando na web': 'web', 'Pesquisando o nicho': 'web', 'Lendo uma página': 'pag',
  'Olhando a agenda': 'agenda', 'Mexendo na agenda': 'agenda', 'Lendo o e-mail': 'email', 'Mandando o e-mail': 'email',
  'Lendo as anotações': 'nota', 'Anotando': 'nota', 'Anotando uma preferência': 'nota', 'Olhando os lembretes': 'nota',
  'Montando o plano': 'plano', 'Organizando as tarefas': 'plano', 'Olhando a prospecção': 'plano',
  'Chamada ao modelo': 'pensar', 'Buscando lojas no Maps': 'pin', 'Escrevendo um rascunho': 'rasc',
};
const ICONE_DA_DECISAO = { esperando: 'relogio', pediu: 'relogio', aceito: 'check', recusado: 'barrado', expirado: 'barrado', vez: 'relogio' };
export function iconeDoPasso(p) {
  if (p?.decisao) return ICONE_DA_DECISAO[p.decisao.estado] ?? 'relogio';
  if (p?.ok === false) return 'erro';
  if (p?.comando) return 'term';
  return POR_FRASE[fraseDoPasso(p?.rotulo)] ?? 'ponto';
}
export const svgDoIcone = (nome, classe = '') => `<svg class="${classe}" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${ICONES[nome] ?? ICONES.ponto}"/></svg>`;

// The server's progress line that is a result ("Tests passed.", "It is live.") takes the green check.
const RESULTADO = /^(testes passaram|está no ar|entrou na main|pronto para você ver)\b/i;
export const linhaDeResultado = (texto) => RESULTADO.test(String(texto ?? '').trim());
