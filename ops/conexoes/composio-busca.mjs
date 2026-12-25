// Search mode of the Composio adapter (composio-mcp.mjs, BRAIN_COMPOSIO_BUSCA=1): instead of one tool per app action,
// two. Claude Code defers MCP tools, but sends the NAME of each in every call: with Revy's accounts there were 426
// Composio names, some 20 thousand characters per call (20 Dec 2026). Here go two names and the server instruction, which says
// which apps are connected. The rest is the same adapter: the list is `listar()`'s (only what the entry may use, with the
// `conta` parameter) and execution is `executar()` (closed list and accounts checked again).
// The "yes" remains per action: the Claude Code approval hook swaps `usar_ferramenta` for the real tool
// (ops/claude-code/aprovacao-espera.mjs, chamadaDeVerdade) before the usual rule.
// Pure module, no network or disk: the hook imports it only for the names.

export const BUSCAR = 'buscar_ferramenta';
export const USAR = 'usar_ferramenta';
export const ACHADOS_PADRAO = 6;
export const MAX_ACHADOS = 15;

const toolkitPeloNome = (tool) => String(tool).split('_')[0].toLowerCase();
const palavras = (s) => String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((p) => p.length >= 2);
// "email" finds "emails" and "issue" finds "issues": a common prefix of 4 letters or more counts as the same word.
const casa = (p, termo) => p === termo || (p.length >= 4 && termo.length >= 4 && (p.startsWith(termo) || termo.startsWith(p)));

// The entry's apps, from the list it may use: the same account cut the list already made.
export const appsDaLista = (lista, toolkitDe = toolkitPeloNome) => [...new Set(lista.map((t) => toolkitDe(t.name)))].sort();

export function ferramentasDaBusca(apps) {
  if (!apps.length) return [];
  return [
    {
      name: BUSCAR,
      description: `Acha a ferramenta de um app conectado pela Composio (${apps.join(', ')}) e devolve o nome, o que faz e os parâmetros. Somente leitura.`,
      inputSchema: {
        type: 'object',
        properties: {
          consulta: { type: 'string', description: 'O que fazer, em inglês, com as palavras do nome da ferramenta: "fetch emails", "send email", "list issues", "create event".' },
          app: { type: 'string', enum: apps, description: 'Procura só neste app.' },
          limite: { type: 'integer', minimum: 1, maximum: MAX_ACHADOS, description: `Quantas devolver (padrão ${ACHADOS_PADRAO}).` },
        },
        required: ['consulta'],
      },
      annotations: { readOnlyHint: true, destructiveHint: false },
    },
    {
      name: USAR,
      description: `Roda uma ferramenta que ${BUSCAR} achou. Ação com efeito pede o "sim" da pessoa antes.`,
      inputSchema: {
        type: 'object',
        properties: {
          ferramenta: { type: 'string', description: `O nome exato que ${BUSCAR} devolveu.` },
          argumentos: { type: 'object', description: 'Os parâmetros da ferramenta, no formato que a busca mostrou ("conta" inclusive, quando ela pede).' },
        },
        required: ['ferramenta', 'argumentos'],
      },
      annotations: { readOnlyHint: false, destructiveHint: true },
    },
  ];
}

export const instrucoesDaBusca = (apps) => apps.length
  ? `Apps conectados pela Composio: ${apps.join(', ')}. Para usar um deles: ${BUSCAR} com o que fazer (em inglês), depois ${USAR} com o nome e os argumentos que a busca devolveu. Ação com efeito pede o "sim" da pessoa.`
  : null;

// The list tools matching the query, from best to worst match: a word in the name is worth 3, only in the description
// it is worth 1. Without a word in the query, those of the app (or the list) in order. Each find carries the whole schema, for the model to call
// `usar_ferramenta` without another round.
export function buscarFerramentas(lista, { consulta, app, limite } = {}, toolkitDe = toolkitPeloNome) {
  const termos = [...new Set(palavras(consulta))];
  const n = Number.isInteger(limite) ? Math.min(Math.max(limite, 1), MAX_ACHADOS) : ACHADOS_PADRAO;
  const doApp = typeof app === 'string' && app.trim() ? app.trim().toLowerCase() : null;
  const pontuadas = lista.filter((t) => !doApp || toolkitDe(t.name) === doApp).map((t) => {
    const nome = palavras(t.name), descricao = palavras(t.description);
    let pontos = 0;
    for (const termo of termos) pontos += nome.some((p) => casa(p, termo)) ? 3 : descricao.some((p) => casa(p, termo)) ? 1 : 0;
    return { t, pontos };
  }).filter((x) => x.pontos > 0 || !termos.length);
  pontuadas.sort((a, b) => b.pontos - a.pontos || a.t.name.length - b.t.name.length || a.t.name.localeCompare(b.t.name));
  const achadas = pontuadas.slice(0, n).map(({ t }) => ({
    ferramenta: t.name,
    efeito: t.annotations?.readOnlyHint === false ? 'pede sim' : 'leitura',
    descricao: t.description,
    parametros: t.inputSchema,
  }));
  return achadas.length ? { achadas } : { achadas, dica: 'Nada casou. Tente outras palavras em inglês, ou passe só o app para ver as dele.' };
}
