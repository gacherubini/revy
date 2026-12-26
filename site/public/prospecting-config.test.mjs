// What of Prospecting Settings does not touch screen: summaries, block going on save, city list and server
// error on right field. Sections themselves tested in browser (site/server/prospecting-config-layout.test.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { PROSPECCAO_PADRAO, validarProspeccao } from '../../ops/prospecting/config.mjs';
import { validarListas, validarNicho } from '../../ops/prospecting/niches.mjs';
import { validarTexto } from '../../ops/prospecting/texts.mjs';
import { campoDoErro, cidadesDoTexto, comBloco, comEnsaioTodo, ensaioResumido, semTitulo, textoDasCidades } from './prospecting-config.mjs';

test('semTitulo: one line per screen part, with singular and missing', () => {
  assert.equal(semTitulo('envio', { ligado: false, liberado: true }), 'Conversas novas pausadas');
  assert.equal(semTitulo('envio', { ligado: true, liberado: true }), 'Abrindo conversas novas');
  assert.equal(semTitulo('envio', { ligado: false, liberado: false }), 'Ainda não liberado nesta versão');
  assert.equal(semTitulo('precos', { escada: [997, 847, 767, 693], mensalidade: 69, entradaPct: 50 }), 'De R$ 997 até R$ 693, mensalidade R$ 69, entrada de 50%');
  assert.equal(semTitulo('precos', { escada: [500], mensalidade: 0, entradaPct: 100 }), 'R$ 500, mensalidade R$ 0, entrada de 100%');
  assert.equal(semTitulo('nichos', { ativo: 3, pausado: 0, rascunho: 0 }), '3 ativos');
  assert.equal(semTitulo('nichos', { ativo: 1, pausado: 2, rascunho: 1 }), '1 ativo, 2 pausados, 1 esperando aprovação');
  assert.equal(semTitulo('nichos', { ativo: 0, pausado: 2, rascunho: 0 }), 'Nenhum ativo, 2 pausados');
  assert.equal(semTitulo('nichos', { ativo: 0, pausado: 0, rascunho: 0 }), 'Nenhum ainda');
});

test('ensaioResumido and comEnsaioTodo: "Aprovar cada mensagem" switch summarizes all types and changes all', () => {
  const todos = { abertura: true, lembrete: true, 'follow-up': true, segunda: true, resposta: true };
  assert.equal(ensaioResumido(todos), 'todos');
  assert.equal(ensaioResumido(Object.fromEntries(Object.keys(todos).map((k) => [k, false]))), 'nenhum');
  assert.equal(ensaioResumido({ ...todos, lembrete: false }), 'alguns');
  const bloco = validarProspeccao({ ritmo: { whatsapp: { diario: 12 } }, ensaio: { lembrete: false } });
  const desligado = comEnsaioTodo(bloco, false);
  assert.ok(Object.values(desligado.ensaio).every((v) => v === false));
  assert.deepEqual(Object.keys(desligado.ensaio), Object.keys(bloco.ensaio), 'os mesmos tipos, nenhum a mais');
  assert.deepEqual({ ...desligado, ensaio: bloco.ensaio }, bloco, 'o resto do bloco igual');
  assert.equal(ensaioResumido(comEnsaioTodo(bloco, true).ensaio), 'todos');
  assert.equal(bloco.ensaio.lembrete, false, 'não mexe no bloco de entrada');
});

test('comBloco: changes screen fields only, carries rest of block and nothing outside', () => {
  const bloco = validarProspeccao({ ritmo: { whatsapp: { primeiroDia: 7 } }, cobranca: { mensalidade: 80 }, respostasLigadas: false });
  const tela = { modelo: 'claude-code', esforco: 'max', conta: 'loja', profundidade: 5, notaMin: 4.5, avaliacoesMin: 30, exigeCelular: false };
  const novo = comBloco(bloco, tela);
  assert.deepEqual(novo, { ...bloco, modelo: 'claude-code', esforco: 'max', conta: 'loja', busca: { profundidade: 5 }, fila: { notaMin: 4.5, avaliacoesMin: 30, exigeCelular: false } });
  assert.deepEqual(validarProspeccao(novo), novo);
  assert.deepEqual(Object.keys(novo).sort(), Object.keys(PROSPECCAO_PADRAO).sort(), 'sem nichos, listas nem textos');
  // What Send line shows: conversations per day, time and weekdays.
  const envio = comBloco(bloco, { ...tela, diario: 12, inicio: 8, fim: 20, diasDaSemana: [1, 2, 3, 4, 5, 6] });
  assert.deepEqual([envio.ritmo.whatsapp.diario, envio.ritmo.horario, envio.ritmo.whatsapp.primeiroDia], [12, { inicio: 8, fim: 20, dias: [1, 2, 3, 4, 5, 6] }, 7]);
  assert.deepEqual(validarProspeccao(envio), envio);
});

test('comBloco: wait before answering and reply hours (days stay)', () => {
  const bloco = validarProspeccao({ ritmo: { horarioRespostas: { dias: [1, 2, 3, 4, 5] } } });
  const tela = { modelo: 'claude-code', esforco: null, conta: null, profundidade: 10, notaMin: 4, avaliacoesMin: 15, exigeCelular: true };
  const novo = comBloco(bloco, { ...tela, esperaResposta: { min: 30, max: 90 }, horarioRespostas: { inicio: 7, fim: 23 } });
  assert.deepEqual(novo.ritmo.whatsapp.resposta, { min: 30, max: 90 });
  assert.deepEqual(novo.ritmo.horarioRespostas, { inicio: 7, fim: 23, dias: [1, 2, 3, 4, 5] });
  assert.deepEqual(novo.ritmo.instagram, bloco.ritmo.instagram);
  assert.deepEqual(validarProspeccao(novo), novo);
  assert.deepEqual(comBloco(bloco, tela).ritmo, bloco.ritmo, 'sem os campos, nada muda');
});

test('cities: one per line, as Google Maps copies, and back', () => {
  const lidas = [{ nome: 'Canoas', lat: -29.9178, lon: -51.1839 }, { nome: 'São Leopoldo, RS', lat: -29.76, lon: -51.14 }, { nome: 'Macapá', lat: 0.03, lon: -51 }];
  assert.deepEqual(cidadesDoTexto('Canoas, -29.9178, -51.1839\n\n  São Leopoldo, RS -29.76 -51.14 \r\nMacapá;0,03;-51'), { cidades: lidas });
  assert.deepEqual(cidadesDoTexto(textoDasCidades(lidas)), { cidades: lidas });
  assert.deepEqual(cidadesDoTexto(''), { cidades: [] });
  for (const ruim of ['Canoas', 'Canoas, -29.9', '-29.9178, -51.1839', '-29,91, -51,18', 'Canoas, -29.9178, oeste']) {
    const { erro } = cidadesDoTexto(`Gravataí, -29.94, -50.99\n${ruim}`);
    assert.match(erro, /^Linha 2: /, ruim);
  }
});

test('campoDoErro: server sentence goes to its field, with screen name', () => {
  const frase = (fazer) => { try { fazer(); } catch (e) { return campoDoErro(e.message); } throw new Error('não recusou'); };
  const nicho = { slug: 'marmoraria', nome: 'Marmoraria', canal: 'whatsapp', buscas: ['marmoraria'], entra: ['granito'] };
  const casos = [
    [() => validarNicho({ ...nicho, entra: ['mar(mor'] }), 'entra', /^O campo "Quem entra na fila" .*mar\(mor/],
    [() => validarNicho({ ...nicho, corta: ['(a+)+'] }), 'corta', /"Quem fica de fora"/],
    [() => validarNicho({ ...nicho, buscas: [] }), 'buscas', /"O que procurar no Maps"/],
    [() => validarNicho({ ...nicho, nome: '' }), 'nome', /"Nome do nicho"/],
    [() => validarNicho({ ...nicho, link: 'x' }), 'link', /"Link de exemplo"/],
    [() => validarListas({ cidades: [{ nome: 'Canoas', lat: 900, lon: 0 }] }), 'cidades', /"Cidades"/],
    [() => validarListas({ franquias: ['a'.repeat(101)] }), 'franquias', /"Franquias que ele pula"/],
    [() => validarListas({ regiao: [' '] }), 'regiao', /"Cidades que entram na fila"/],
    [() => validarTexto({ chave: 'roteiro', texto: '' }), 'texto', /^O texto deve ter/],
    [() => validarProspeccao({ busca: { profundidade: 99 } }), 'profundidade', /1 a 20/],
    [() => validarProspeccao({ fila: { notaMin: null } }), 'notaMin', /0 a 5/],
    [() => validarProspeccao({ fila: { avaliacoesMin: -1 } }), 'avaliacoesMin', /avaliações/],
    [() => validarProspeccao({ conta: '!' }), 'conta', /conta/],
    [() => validarProspeccao({ ritmo: { horario: { inicio: 18, fim: 9 } } }), 'horario', /começar antes de terminar/],
    [() => validarProspeccao({ ritmo: { horario: { fim: 30 } } }), 'horario', /fim do horário/],
    [() => validarProspeccao({ ritmo: { horario: { dias: [] } } }), 'dias', /dias do horário/],
    [() => validarProspeccao({ ritmo: { whatsapp: { resposta: { max: 400 } } } }), 'esperaResposta', /espera máxima antes de responder/],
    [() => validarProspeccao({ ritmo: { whatsapp: { resposta: { min: 50, max: 40 } } } }), 'esperaResposta', /mínimo maior/],
    [() => validarProspeccao({ ritmo: { horarioRespostas: { inicio: 22, fim: 8 } } }), 'horarioRespostas', /horário das respostas deve começar/],
    [() => validarProspeccao({ ritmo: { horarioRespostas: { fim: 30 } } }), 'horarioRespostas', /fim do horário das respostas/],
    [() => validarProspeccao({ ritmo: { horarioRespostas: { dias: [] } } }), 'horarioRespostas', /dias do horário das respostas/],
    [() => validarProspeccao({ ritmo: { whatsapp: { diario: 0 } } }), 'diario', /teto diário/],
  ];
  for (const [fazer, campo, texto] of casos) {
    const r = frase(fazer);
    assert.equal(r.campo, campo); assert.match(r.frase, texto);
    assert.doesNotMatch(r.frase, /campo (entra|corta|buscas|nome|link|cidades)\b|compila|regiao/);
  }
  assert.equal(campoDoErro('Já existe um nicho com o nome "Pet shop".').campo, 'nome');
  // Start and end live in same field, Time.
  for (const f of ['O fim do horário deve ser depois do início.', 'O início do horário deve ser um inteiro de 0 a 24.']) assert.equal(campoDoErro(f).campo, 'horario');
  // What is not of these sections stays for caller (page error or form's).
  for (const outra of ['O nome não pode ficar vazio.', 'Conta inválida: x.', 'O painel não respondeu.']) assert.deepEqual(campoDoErro(outra), { campo: null, frase: outra });
});
