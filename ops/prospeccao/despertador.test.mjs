import test from 'node:test'
import assert from 'node:assert/strict'
import {
  abandonou, chegou, comecou, ligar, novoDespertador, prontas, respondida, soltar, soltarNaMao, terminou, travar,
} from './despertador.mjs'

test('round stopped by Gustavo counts no attempt and store keeps waiting', () => {
  const d = novoDespertador()
  const J1 = '5551000000001@s.whatsapp.net'
  ligar(d, true)
  chegou(d, J1, new Date(Date.UTC(2026, 9, 27, 13, 0)))
  comecou(d, [J1], new Date(Date.UTC(2026, 9, 27, 13, 2)))
  abandonou(d)
  assert.equal(d.rodando, null)
  assert.equal(d.pendentes[J1].tentativas, 0)
  assert.deepEqual(prontas(d, new Date(Date.UTC(2026, 9, 27, 13, 3)), { silencioMs: 15_000 }), [J1])
})

test('finished ok returns who left pendings (who wrote midway stays)', () => {
  const d = novoDespertador()
  const [A, B] = ['5551000000001@s.whatsapp.net', '5551000000002@s.whatsapp.net']
  const t = Date.UTC(2026, 9, 27, 13, 0)
  chegou(d, A, new Date(t))
  chegou(d, B, new Date(t))
  comecou(d, [A, B], new Date(t + 60_000))
  chegou(d, B, new Date(t + 70_000))
  const r = terminou(d, { ok: true })
  assert.deepEqual(r.respondidas, [A])
  assert.ok(d.pendentes[B])
})

const J = '5551999998888@s.whatsapp.net'
const TERCA_10H = Date.UTC(2026, 9, 27, 13, 0) // Tuesday, 10h in SP
const DOMINGO_23H = Date.UTC(2026, 10, 2, 2, 0) // Sunday, 23h in SP
const em = (ms, s) => new Date(ms + s * 1000)
const SIL = { silencioMs: 15_000 }

const novoLigado = () => {
  const d = novoDespertador()
  ligar(d, true)
  return d
}

test('novoDespertador starts off', () => {
  assert.equal(novoDespertador().ligado, false)
})

test('off wakes nobody; on enabling wakes accumulated', () => {
  const d = novoDespertador()
  chegou(d, J, em(TERCA_10H, 0))
  assert.deepEqual(prontas(d, em(TERCA_10H, 90), SIL), [])
  ligar(d, true)
  assert.deepEqual(prontas(d, em(TERCA_10H, 90), SIL), [J])
})

test('on answers off hours', () => {
  const d = novoDespertador()
  chegou(d, J, new Date(DOMINGO_23H))
  ligar(d, true)
  assert.deepEqual(prontas(d, em(DOMINGO_23H, 90), SIL), [J])
})

test('three messages in row wake once, 15 s after last', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  chegou(d, J, em(TERCA_10H, 20))
  chegou(d, J, em(TERCA_10H, 40))
  assert.deepEqual(prontas(d, em(TERCA_10H, 50), SIL), [])
  assert.deepEqual(prontas(d, em(TERCA_10H, 56), SIL), [J])
})

test('with agent running, nothing', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  comecou(d, ['outro@s.whatsapp.net'], em(TERCA_10H, 10))
  assert.deepEqual(prontas(d, em(TERCA_10H, 100), SIL), [])
})

test('Gustavo lock holds 30 min', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  travar(d, em(TERCA_10H, 0))
  assert.deepEqual(prontas(d, em(TERCA_10H, 29 * 60), SIL), [])
  assert.deepEqual(prontas(d, em(TERCA_10H, 31 * 60), SIL), [J])
  travar(d, em(TERCA_10H, 31 * 60))
  soltar(d)
  assert.deepEqual(prontas(d, em(TERCA_10H, 32 * 60), SIL), [J])
})

test('failure returns once; second time gives up', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  comecou(d, [J], em(TERCA_10H, 100))
  assert.deepEqual(terminou(d, { ok: false }), { desistiu: [], respondidas: [] })
  assert.deepEqual(prontas(d, em(TERCA_10H, 200), SIL), [J])
  comecou(d, [J], em(TERCA_10H, 200))
  assert.deepEqual(terminou(d, { ok: false }), { desistiu: [J], respondidas: [] })
  assert.deepEqual(prontas(d, em(TERCA_10H, 300), SIL), [])
})

test('accumulated with 1 earlier failure enters once on enabling and vanishes on ok', () => {
  const d = novoDespertador()
  chegou(d, J, em(TERCA_10H, 0))
  ligar(d, true)
  comecou(d, [J], em(TERCA_10H, 100))
  terminou(d, { ok: false })
  assert.equal(d.pendentes[J].tentativas, 1)
  assert.deepEqual(prontas(d, em(TERCA_10H, 200), SIL), [J])
  comecou(d, [J], em(TERCA_10H, 200))
  terminou(d, { ok: true })
  assert.equal(d.pendentes[J], undefined)
})

test('ok removes from pendings', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  comecou(d, [J], em(TERCA_10H, 100))
  assert.deepEqual(terminou(d, { ok: true }), { desistiu: [], respondidas: [J] })
  assert.deepEqual(prontas(d, em(TERCA_10H, 300), SIL), [])
})

test('message arriving during run stays for next', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  comecou(d, [J], em(TERCA_10H, 100))
  chegou(d, J, em(TERCA_10H, 150))
  terminou(d, { ok: true })
  assert.deepEqual(prontas(d, em(TERCA_10H, 300), SIL), [J])
})

test('answered removes jid', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  respondida(d, J)
  assert.deepEqual(prontas(d, em(TERCA_10H, 100), SIL), [])
})

test('reply older than her last message does not remove from queue', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 30))
  respondida(d, J, em(TERCA_10H, 10).getTime())
  assert.deepEqual(prontas(d, em(TERCA_10H, 100), SIL), [J])
  respondida(d, J, em(TERCA_10H, 40).getTime())
  assert.deepEqual(prontas(d, em(TERCA_10H, 200), SIL), [])
})

test('lock with agent running refused', () => {
  const d = novoLigado()
  comecou(d, [J], em(TERCA_10H, 0))
  assert.deepEqual(travar(d, em(TERCA_10H, 1)), { ok: false, erro: 'agente-rodando' })
  assert.equal(d.trava, null)
  terminou(d, { ok: true })
  assert.equal(travar(d, em(TERCA_10H, 2)).ok, true)
})

test('lock never shortens: request\'s (600 min) holds even with a W locks midway', () => {
  const d = novoLigado()
  chegou(d, J, em(TERCA_10H, 0))
  travar(d, em(TERCA_10H, 0), 600)
  const r = travar(d, em(TERCA_10H, 60))
  assert.deepEqual(r, { ok: true, ate: TERCA_10H + 600 * 60_000 })
  assert.deepEqual(prontas(d, em(TERCA_10H, 40 * 60), SIL), [])
})

test('hand release frees lock', () => {
  const d = novoLigado()
  travar(d, em(TERCA_10H, 0), 600)
  assert.deepEqual(soltarNaMao(d), { ok: true })
  assert.equal(d.trava, null)
})

test('alarm remembers model of who turned replies on', () => {
  const d = novoDespertador()
  assert.equal(d.modelo, null)
  ligar(d, true, 'claude')
  assert.equal(d.modelo, 'claude')
  ligar(d, true)
  assert.equal(d.modelo, 'claude')
  ligar(d, false)
  assert.equal(d.modelo, 'claude')
  assert.equal(d.ligado, false)
})
