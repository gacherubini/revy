// The owner pastes the OpenCode Go key (or a direct DeepSeek one) on the dashboard, in the Settings step.
// The same path as composio-ligar.mjs: checks with the provider before writing, stores in .env (0600, atomic), puts it in the
// dashboard environment, fixes the default model if the current one was left without a key, regenerates the config and restarts the gateway.
// The key never leaves here: not in the response, nor the error, nor the log, nor the commit (.env is not in `mexidos`).
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { arquivoModelo, relativo } from '../../ops/comum/caminhos.mjs';
import { definirVariavel } from '../../ops/comum/env-arquivo.mjs';
import { erro, gravarAtomico } from '../../ops/comum/util.mjs';
import { CHAVES_MODELO, credencialDoPrimario, modeloDoConectado, salvarModelo } from '../../ops/agente/modelo.mjs';
import { conferirChave } from '../../ops/agente/provedor.mjs';
import { naFila } from './agentes.mjs';

// Only DeepSeek providers: Claude comes in by subscription (Claude Code login), not by key.
export const PROVEDORES_DA_CHAVE = Object.freeze(['opencode-go', 'deepseek']);
// bash reads .env without quotes: no space, `$`, backtick, quotes, `;`, `&` or `#`. The same rule as modelos.mjs.
const CHAVE_SEGURA = /^[A-Za-z0-9._+/=:-]{8,512}$/;
const MARCA = { 'opencode-go': 'OpenCode', deepseek: 'DeepSeek' };
const NOME = { 'opencode-go': 'O OpenCode', deepseek: 'O DeepSeek' };

const lerOuNull = (arquivo) => existsSync(arquivo) ? readFileSync(arquivo, 'utf8') : null;
function devolver(arquivo, texto, modo) {
  if (texto === null) return rmSync(arquivo, { force: true });
  if (!modo) return gravarAtomico(arquivo, texto);
  const temporario = arquivo + '.tmp';
  writeFileSync(temporario, texto, { mode: modo });
  if (process.platform !== 'win32') chmodSync(temporario, modo);
  renameSync(temporario, arquivo);
}

export async function ligarChaveDeModelo({ raiz, env, provedor, chave, buscar = fetch, conferir = conferirChave, regenerar, reiniciar }) {
  if (!PROVEDORES_DA_CHAVE.includes(provedor)) throw erro(400, 'Escolha de onde é a sua chave.');
  if (typeof chave !== 'string' || !CHAVE_SEGURA.test(chave.trim())) throw erro(400, 'Essa chave não confere. Copie de novo, sem espaço, e cole aqui.');
  const valor = chave.trim(), variavel = CHAVES_MODELO[provedor];
  let estado;
  try { estado = await conferir({ provedor, chave: valor, buscar }); } catch { estado = 'sem-resposta'; }
  if (estado === 'chave-recusada') throw erro(400, `${NOME[provedor]} recusou a chave. Copie de novo e cole aqui.`);
  if (estado !== 'ok' && estado !== 'sem-saldo') throw erro(502, `${NOME[provedor]} não respondeu agora. Tente de novo em instantes.`);
  return naFila(raiz, async () => {
    const arqEnv = join(raiz, '.env'), arqModelo = arquivoModelo(raiz);
    const guardado = { env: lerOuNull(arqEnv), modelo: lerOuNull(arqModelo), valor: env[variavel] };
    const mexidos = [];
    try {
      definirVariavel(raiz, variavel, valor);
      env[variavel] = valor;
      // The default model only changes if the current one was left without a key (first key, or provider switch); the owner's choice stays.
      if (credencialDoPrimario(raiz, env).estado !== 'ok') {
        const novo = modeloDoConectado(env);
        if (novo) { salvarModelo(raiz, novo); mexidos.push(relativo.modelo); }
      }
      await regenerar();
    } catch (e) {
      try { devolver(arqEnv, guardado.env, 0o600); devolver(arqModelo, guardado.modelo); }
      catch (falha) { console.error(`chave-modelo: não foi possível desfazer (${falha?.code ?? 'erro'})`); }
      if (guardado.valor === undefined) delete env[variavel]; else env[variavel] = guardado.valor;
      // The message of whoever failed may quote the environment: only the generic one goes out.
      console.error(`chave-modelo: não foi possível ligar (${e?.code ?? 'erro'})`);
      throw erro(500, 'Não deu para guardar a chave. Nada mudou; tente de novo.');
    }
    const aviso = estado === 'sem-saldo' ? `Chave ligada, mas a conta do ${MARCA[provedor]} está sem saldo ou sem cota.` : null;
    try { await reiniciar(); } catch { return { mexidos, aviso, erroAoReiniciar: true }; }
    return { mexidos, aviso };
  });
}
