// The folders issue 81 renamed to English, old -> new. `esteira.sensivel` (config/cliente.json) of an installation may still cite the old
// name. A subfolder is only here when its own name changed; the most specific one comes first.
const PASTAS = [
  ["ops/prospeccao/teste/origem-sintetica", "ops/prospecting/fixtures/synthetic-source"],
  ["ops/arquivos/teste/design/fontes", "ops/files/fixtures/design/fonts"],
  ["ops/agente/modelos-de-agente", "ops/agent/agent-templates"],
  ["ops/comum/banco/migracoes", "ops/common/database/migrations"],
  ["ops/conexoes/whatsapp-pessoal", "ops/connections/personal-whatsapp"],
  ["ops/evals/usuario/arquivos", "ops/evals/user/files"],
  ["ops/prospeccao/modelos-padrao", "ops/prospecting/default-templates"],
  ["ops/prospeccao/textos-padrao", "ops/prospecting/default-texts"],
  ["ops/prospeccao/teste", "ops/prospecting/fixtures"],
  ["ops/arquivos/teste", "ops/files/fixtures"],
  ["ops/claude-code/teste", "ops/claude-code/fixtures"],
  ["ops/comum/banco", "ops/common/database"],
  ["ops/evals/usuario", "ops/evals/user"],
  ["site/publico/personagens", "site/public/characters"],
  ["site/publico/idiomas", "site/public/languages"],
  ["site/servidor/teste", "site/server/fixtures"],
  ["landing/public/assets/turma", "landing/public/assets/team"],
  ["landing/endereco-antigo", "landing/old-address"],
  ["modelos/demo-en/arquivos", "templates/demo-en/files"],
  ["modelos/demo/arquivos", "templates/demo/files"],
  ["vendor/esteira/fontes", "vendor/pipeline/fonts"],
  ["entrar/publico", "signin/public"],
  ["desktop/paginas", "desktop/pages"],
  ["docs/midia", "docs/media"],
  ["ops/agente", "ops/agent"],
  ["ops/aprovacao", "ops/approval"],
  ["ops/arquivos", "ops/files"],
  ["ops/canal", "ops/channel"],
  ["ops/comum", "ops/common"],
  ["ops/conexoes", "ops/connections"],
  ["ops/empresa", "ops/company"],
  ["ops/esteira", "ops/pipeline"],
  ["ops/observabilidade", "ops/observability"],
  ["ops/operacao", "ops/operations"],
  ["ops/pessoas", "ops/people"],
  ["ops/prospeccao", "ops/prospecting"],
  ["ops/rotinas", "ops/routines"],
  ["ops/testes", "ops/tests"],
  ["site/publico", "site/public"],
  ["site/servidor", "site/server"],
  ["vendor/esteira", "vendor/pipeline"],
  ["modelos", "templates"],
  ["entrar", "signin"],
];

// The prefix with the folder's new name, or null when it does not cite a renamed folder. A prefix that goes down to a file becomes the
// whole folder: the file's name changed too, and checking more is safer than losing it.
// shortcut: a renamed file cited one by one in a folder that kept its name (`desktop/local/sessao.mjs`) is not translated; add it here if an installation has one.
export function prefixoNovo(prefixo) {
  const par = PASTAS.find(([antiga]) => `${prefixo}/`.startsWith(`${antiga}/`));
  if (!par) return null;
  const resto = prefixo.slice(par[0].length);
  return par[1] + (/\.[^/]+$/.test(resto) ? "/" : resto);
}
