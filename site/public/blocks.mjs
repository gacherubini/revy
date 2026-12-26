// Marked blocks in the agent speech (apply in any agent conversation, on both engines):
//   ```opcoes  {"pergunta": "...", "opcoes": ["a", "b"], "varias": false}   -> card with options to click
//   ```rotina  {"nome": "...", "horario": "0 8 * * 1-5", "pedido": "..."}   -> routine proposal (card in the conversation)
// A valid block leaves the text; a malformed one stays as it came (the dashboard shows it as code). Sizes have a cap.
// A question with a small defect stays a question: the model writes the block, and nobody answers raw JSON in the conversation.
const BLOCO = /```(opcoes|rotina)[ \t]*\n([\s\S]*?)\n?```/g;
// `opcoes`: up to how many become buttons; `lista`: up to how many lines the big list takes in the text.
export const LIMITES = { pergunta: 500, opcao: 300, opcoes: 12, lista: 50, nome: 60, horario: 100, pedido: 500 };
const texto = (v, max) => (typeof v === 'string' && v.trim() && v.trim().length <= max && !/[\u0000-\u001f\u007f]/.test(v.trim()) ? v.trim() : null);

// The text of an option (or the question) in one line. The model sometimes sends a number, or an object with the label inside.
export function textoDaOpcao(o) {
  const v = o && typeof o === 'object' ? o.label ?? o.texto ?? o.titulo : o;
  return typeof v === 'string' || Number.isFinite(v) ? String(v).replace(/[\s\u0000-\u001f\u007f]+/g, ' ').trim() : '';
}
const cortar = (s, max) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
function opcoesDe(j) {
  const pergunta = cortar(textoDaOpcao(j?.pergunta), LIMITES.pergunta), vistas = new Set();
  const opcoes = (Array.isArray(j?.opcoes) ? j.opcoes : []).map((o) => cortar(textoDaOpcao(o), LIMITES.opcao))
    .filter((o) => o && !vistas.has(o.toLowerCase()) && vistas.add(o.toLowerCase()));
  if (!pergunta && !opcoes.length) return null;
  // List too big for buttons: stays written in the speech, and the card asks for a text answer.
  if (opcoes.length > LIMITES.opcoes) {
    const lista = opcoes.slice(0, LIMITES.lista).map((o, i) => `${i + 1}. ${o}`).join('\n');
    return { pergunta, opcoes: [], varias: false, lista: opcoes.length > LIMITES.lista ? `${lista}\n…` : lista };
  }
  return { pergunta, opcoes, varias: j.varias === true && opcoes.length > 1 };
}
function rotinaDe(j) {
  const horario = texto(j?.horario, LIMITES.horario), pedido = texto(j?.pedido, LIMITES.pedido);
  if (!horario || !pedido) return null;
  const nome = j.nome === undefined ? undefined : texto(j.nome, LIMITES.nome);
  if (nome === null) return null;
  return { ...(nome && { nome }), horario, pedido };
}

// { text without the valid blocks, opcoes: [...], rotinas: [...] }, all valid blocks, in the order they came.
export function lerBlocos(entrada) {
  const original = typeof entrada === 'string' ? entrada : '';
  const opcoes = [], rotinas = [];
  const limpo = original.replace(BLOCO, (inteiro, tipo, corpo) => {
    let j; try { j = JSON.parse(corpo); } catch { return inteiro; }
    const v = tipo === 'opcoes' ? opcoesDe(j) : rotinaDe(j);
    if (!v) return inteiro;
    if (tipo === 'rotina') { rotinas.push(v); return ''; }
    const { lista = '', ...pergunta } = v;
    opcoes.push(pergunta);
    return lista;
  });
  return { texto: opcoes.length || rotinas.length ? limpo.replace(/\n{3,}/g, '\n\n').trim() : original, opcoes, rotinas };
}
