// The folders and files issue 81 renamed to English, old -> new. `esteira.sensivel` (config/cliente.json) of an installation may still cite the old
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

// The files renamed inside folders that kept their name, without the extension. Workflows are left out: they are always sensitive.
const ARQUIVOS = Object.entries({
  "desktop": {
    "depois-de-empacotar": "after-pack", icone: "icon", "idioma-layout": "language-layout", logica: "logic",
    "mac-de-ponta-a-ponta": "mac-end-to-end", "juntar-yml-mac": "merge-yml-mac", progresso: "progress", recursos: "resources",
    "assinar-mac": "sign-mac", fontes: "sources", textos: "texts", "de-fora": "third-party", "atualizacao-mac": "update-mac",
    atualizacao: "update", "windows-gateway-interrompido": "windows-gateway-interrupted", "windows-atualizacao": "windows-update",
  },
  "desktop/local": {
    banco: "database", desenvolvedor: "developer", "logica-local": "local-logic", "modo-local": "local-mode",
    "openclaw-pronto": "openclaw-prebuilt", caminhos: "paths", "processos-mac": "processes-mac", "progresso-npm": "progress-npm",
    sessao: "session", tarefa: "task", bilhete: "ticket",
  },
  "docs/en": {
    arquitetura: "architecture", glossario: "glossary", "whatsapp-pessoal": "personal-whatsapp", instalar: "where-to-install",
  },
  "landing/public/assets": {
    "caso-crm-v2-en-cel": "case-crm-v2-en-phone", "caso-crm-v2-en": "case-crm-v2-en", "caso-crm-v2-cel": "case-crm-v2-phone",
    "caso-crm-v2": "case-crm-v2",
  },
  "landing/public/assets/logo": {
    "revy-logo-preto": "revy-logo-black", "revy-logo-branco": "revy-logo-white",
  },
  "landing/public/js": {
    conversas: "conversations", icones: "icons", sons: "sounds", textos: "texts",
  },
  "ops/claude-code": {
    contas: "accounts", "repo-qualquer": "any-repo", "aprovacao-hook": "approval-hook", "aprovacao-espera": "approval-wait",
    navegadores: "browsers", "conexoes-mcp": "connections-mcp", "ciclo-seguranca": "cycle-security", ciclo: "cycle",
    ambiente: "environment", execucao: "execution", "pr-existente": "existing-pr", "so-na-pasta-hook": "folder-only-hook",
    "so-na-pasta": "folder-only", "ajudantes-pasta": "helpers-folder", "ajudantes-hook": "helpers-hook", limites: "limits",
    "trava-hook": "lock-hook", trava: "lock", "memoria-mcp": "memory-mcp", "nao-entrou": "not-signed-in", permissoes: "permissions",
    recorte: "project-subset", "sonda-projetos": "projects-probe", "prospeccao-mcp": "prospecting-mcp", "so-leitura": "read-only",
    "pesquisa-mcp": "research-mcp", "rotina-decisao": "routine-decision", "rotina-gh": "routine-gh", "rotina-hook": "routine-hook",
    "rotina-mcp": "routine-mcp", "git-seguro": "safe-git", "salvar-no-brain": "save-to-brain", "escopo-checagem": "scope-check",
    escopos: "scopes", vagas: "slots", fluxo: "stream", "equipe-mcp": "team-mcp", "tempo-do-turno": "turn-time",
  },
  "ops/docker": {
    entrada: "entrypoint", idioma: "language", processos: "processes", entrar: "signin", atualizar: "update", conferir: "verify",
  },
  "ops/evals": {
    casos: "cases", criterios: "criteria", rodar: "run",
  },
  "ops": {
    "instalar-vps": "install-vps",
  },
  "ops/skills": {
    "skills-do-motor-conteudo": "engine-skills-content", "skills-do-motor": "engine-skills", "scripts-ponte": "scripts-bridge",
    "scripts-checagem": "scripts-check", "scripts-execucao": "scripts-execution", "skills-qualidade": "skills-quality",
    "quem-usa": "who-uses",
  },
  "vendor/superpowers": {
    origem: "origin",
  },
}).flatMap(([pasta, nomes]) => Object.entries(nomes).map(([antigo, novo]) => [`${pasta}/${antigo}`, `${pasta}/${novo}`]));

// The new prefixes for one that cites an old name; empty when it cites none. It may stop partway through a name, and then every name it
// could reach counts. Inside a renamed folder the last piece is dropped: the file's name changed too, and checking more is safer than losing it.
export function prefixosNovos(prefixo) {
  if (!prefixo) return [];
  const novos = [...PASTAS, ...ARQUIVOS].filter(([antigo]) => antigo.startsWith(prefixo)).map(([, novo]) => novo);
  const pasta = PASTAS.find(([antiga]) => prefixo.startsWith(`${antiga}/`));
  if (pasta) novos.push(pasta[1] + prefixo.slice(pasta[0].length, prefixo.lastIndexOf("/") + 1));
  const arquivo = ARQUIVOS.find(([antigo]) => prefixo.startsWith(`${antigo}.`));
  if (arquivo) novos.push(arquivo[1] + prefixo.slice(arquivo[0].length));
  return novos;
}
