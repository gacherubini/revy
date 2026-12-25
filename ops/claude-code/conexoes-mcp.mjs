// Claude Code connections (go in --mcp-config): the same ones the entry gets in OpenClaw, by the single rule
// (conexoesDaEntrada), Revy included. Claude Code's environment is filtered (ambiente.mjs), so the integration and adapter
// variables go with the VALUE, not as ${VAR}. A failing read (missing or unreadable registry): no
// connection. The account server names (`composio` and each direct login) are those of `servidores`; `permissoes.mjs`
// receives them in `conexoes` and Task 1.5 wires the approval hook on `mcp__<name>__*` for all of them.
// `busca` (the chat): Composio goes in search mode (composio-busca.mjs), with two tools instead of one per app action.
import { join } from "node:path";
import { raizDoMotor } from "../comum/raizes.mjs";
import { REVY } from "../agente/agentes.mjs";
import { variaveisDe } from "../agente/config.mjs";
import { lerIntegracoesAtivas } from "../conexoes/integracoes.mjs";
import { conexoesDaEntrada, lerConexoes } from "../conexoes/conexoes-da-entrada.mjs";
import { donoDe } from "../pessoas/pessoa.mjs";
import { donoDoWhatsapp, pessoasComConta } from "../conexoes/whatsapp-pessoal/comum.mjs";

// Names of the session's fixed servers: a direct connection with the same name never replaces them.
const RESERVADOS = new Set(["composio", "navegador", "prospeccao", "memoria", "whatsapp", "pesquisa"]);
const NADA = () => ({ servidores: {}, navegador: false });

export function mcpDaEntrada({ raiz, pessoa, agente = REVY, env = process.env, motor = raizDoMotor(), node = process.execPath, busca = false }) {
  try {
    const c = lerConexoes(raiz);
    const r = conexoesDaEntrada({ ...c, p: pessoa, a: agente });
    const servidores = {};
    const externas = lerIntegracoesAtivas(raiz);
    const integracao = Object.values(externas).find((i) => i.modo === "leitura");
    if (integracao && (r.composio.length || r.composioAoVivo)) {
      const variaveis = Object.fromEntries(Object.keys(variaveisDe(integracao)).filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
      const dono = c.pessoas[pessoa]?.dono === true ? pessoa : donoDe(c.pessoas);
      if (dono) servidores.composio = { command: node, args: [join(motor, "ops", "conexoes", "composio-mcp.mjs")], env: { BRAIN_RAIZ: raiz, BRAIN_PESSOA: dono, BRAIN_AGENTE: agente, BRAIN_FALANTE: pessoa, ...(busca ? { BRAIN_COMPOSIO_BUSCA: "1" } : {}), ...variaveis } };
    }
    for (const nome of r.diretas) {
      if (RESERVADOS.has(nome) || !/^[a-z0-9_-]+$/i.test(nome)) continue;
      servidores[nome] = { command: node, args: [join(motor, "ops", "conexoes", "mcp-conexao.mjs")], env: { BRAIN_RAIZ: raiz, CONEXAO: nome } };
    }
    // Personal WhatsApp: the person goes fixed here; the server only sees their conversations.
    if (r.whatsapp && donoDoWhatsapp(c.pessoas, pessoa) && pessoasComConta(raiz).includes(pessoa)) servidores.whatsapp = { command: node, args: [join(motor, "ops", "conexoes", "whatsapp-pessoal", "mcp.mjs")], env: { BRAIN_RAIZ: raiz, BRAIN_PESSOA: pessoa } };
    return { servidores, navegador: r.navegador };
  } catch (e) {
    console.error(`conexões do Claude Code: leitura falhou (${e?.code ?? e?.name ?? "erro"}); sessão sem conexões`);
    return NADA();
  }
}
