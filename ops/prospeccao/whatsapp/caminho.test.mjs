import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { FORA, soEmPrints } from './caminho.mjs'

// A disposable root with prospeccao/prints/, a neighbor folder prints-evil/ and a secret outside.
function montar(t) {
  const raiz = mkdtempSync(join(tmpdir(), 'caminho-'))
  t.after(() => rmSync(raiz, { recursive: true, force: true, maxRetries: 9, retryDelay: 50 }))
  const dados = join(raiz, 'prospeccao', 'prints')
  mkdirSync(join(dados, 'msg'), { recursive: true })
  mkdirSync(join(raiz, 'prints-evil'))
  mkdirSync(join(raiz, 'fora'))
  writeFileSync(join(dados, 'msg', 'oi.txt'), 'oi')
  writeFileSync(join(raiz, 'fora', 'segredo'), 'chave')
  writeFileSync(join(raiz, 'prints-evil', 'x.txt'), 'x')
  for (const p of ['wa-sessao', 'perfil-chrome', 'perfil-instagram']) {
    mkdirSync(join(dados, p))
    writeFileSync(join(dados, p, 'creds.json'), '{}')
  }
  return { raiz, dados }
}

const recusa = (fn) => assert.throws(fn, (e) => e.code === FORA)

test('soEmPrints accepts file inside prints (read and write, absolute and cwd-relative)', (t) => {
  const { dados } = montar(t)
  const real = realpathSync.native(dados)
  assert.equal(soEmPrints(join(dados, 'msg', 'oi.txt'), { pasta: dados }), join(real, 'msg', 'oi.txt'))
  assert.equal(soEmPrints(relative(process.cwd(), join(dados, 'msg', 'oi.txt')), { pasta: dados }), join(real, 'msg', 'oi.txt'))
  // Write: file (and even folder) does not exist yet.
  assert.equal(soEmPrints(join(dados, 'novo.json'), { pasta: dados, gravar: true }), join(real, 'novo.json'))
  assert.equal(soEmPrints(join(dados, 'msg', 'sub', 'novo.json'), { pasta: dados, gravar: true }), join(real, 'msg', 'sub', 'novo.json'))
})

test('soEmPrints refuses outside prints: relative with .., absolute, neighbor folder, dados itself', (t) => {
  const { raiz, dados } = montar(t)
  for (const gravar of [false, true]) {
    recusa(() => soEmPrints(join(dados, '..', '..', 'fora', 'segredo'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(relative(process.cwd(), join(raiz, 'fora', 'segredo')), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(tmpdir(), 'qualquer.txt'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(raiz, 'prints-evil', 'x.txt'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(dados, { pasta: dados, gravar }))
    recusa(() => soEmPrints('', { pasta: dados, gravar }))
    recusa(() => soEmPrints(undefined, { pasta: dados, gravar }))
  }
})

test('soEmPrints refuses session and profile folders inside prints', (t) => {
  const { dados } = montar(t)
  for (const p of ['wa-sessao', 'perfil-chrome', 'perfil-instagram']) {
    for (const gravar of [false, true]) {
      recusa(() => soEmPrints(join(dados, p, 'creds.json'), { pasta: dados, gravar }))
      recusa(() => soEmPrints(join(dados, p, 'novo.json'), { pasta: dados, gravar }))
      recusa(() => soEmPrints(join(dados, p), { pasta: dados, gravar }))
    }
  }
})

test('soEmPrints follows links: link inside prints pointing outside refused', (t) => {
  const { raiz, dados } = montar(t)
  // junction: on Windows needs no privilege; on Linux becomes common folder link.
  symlinkSync(join(raiz, 'fora'), join(dados, 'atalho'), 'junction')
  symlinkSync(join(dados, 'wa-sessao'), join(dados, 'sessao2'), 'junction')
  // Broken link: writing through it would create target outside.
  symlinkSync(join(raiz, 'fora', 'nao-existe'), join(dados, 'quebrado'), 'junction')
  for (const gravar of [false, true]) {
    recusa(() => soEmPrints(join(dados, 'quebrado'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(dados, 'quebrado', 'novo.json'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(dados, 'atalho', 'segredo'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(dados, 'atalho', 'novo.json'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(dados, 'sessao2', 'creds.json'), { pasta: dados, gravar }))
  }
})

test('soEmPrints refuses file link outward and broken link (when system lets create)', (t) => {
  const { raiz, dados } = montar(t)
  try {
    symlinkSync(join(raiz, 'fora', 'segredo'), join(dados, 'msg', 'link.txt'), 'file')
    symlinkSync(join(raiz, 'fora', 'nao-existe'), join(dados, 'msg', 'quebrado.txt'), 'file')
  } catch (e) {
    if (e.code === 'EPERM') return t.skip('sem permissão para link de arquivo')
    throw e
  }
  for (const gravar of [false, true]) {
    recusa(() => soEmPrints(join(dados, 'msg', 'link.txt'), { pasta: dados, gravar }))
    recusa(() => soEmPrints(join(dados, 'msg', 'quebrado.txt'), { pasta: dados, gravar }))
  }
})

test('soEmPrints with nonexistent prints refuses all', (t) => {
  const { raiz } = montar(t)
  recusa(() => soEmPrints(join(raiz, 'nada', 'x.txt'), { pasta: join(raiz, 'nada') }))
})
