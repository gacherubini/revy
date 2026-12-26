// Which tool calls of a Developer session weigh on the computer: a test command, or the browser. Pure, and without dependencies: heavy-hook.mjs
// loads it in a separate process, on every command. ops/operations/measure-memory.mjs uses the same rule on the process list.
//   ehComandoPesado(ferramenta, entrada)      it needs the heavy turn
//   testeEmSegundoPlano(ferramenta, entrada)  a test that keeps running after the call returns: refused, or the turn would come back too early
// Approximate by nature. When in doubt it is a test: a wrong "yes" only waits its turn, a wrong "no" weighs without one. The text a command
// only mentions (grep "npm test", a commit message, a file being written) is not a command.

const conjunto = (texto) => new Set(texto.trim().split(/\s+/));
const RODADORES = conjunto("jest vitest mocha ava tap jasmine karma c8 nyc wdio nightwatch testcafe pytest py.test nose2 tox nox behave unittest phpunit pest paratest codecept rspec cucumber bats ctest gotestsum");
const NAVEGADOR = /^(?:google-chrome(?:-\w+)?|chrome|chromium(?:-browser)?|msedge|microsoft-edge(?:-\w+)?|firefox)$/;
// Subcommands that only install or read: they open no test.
const LEVES = { playwright: conjunto("install install-deps uninstall show-report merge-reports"), cypress: conjunto("install verify cache version info") };
// The name of a script or target (`test:unit`, `:app:test`, `check`, `testDebug`).
const NOME = /(?:^|[^a-z0-9])(?:tests?|specs?|e2e|checks?|verify|coverage|cypress|playwright|vitest|jest|pytest|ci)(?:$|[^a-z0-9])|^test|Test/;
// The path of a script that is run.
const ARQUIVO = /(?:^|[/._-])(?:tests?|specs?|e2e)(?:[/._-]|$)/i;
// The test is the subcommand.
const COM_SUBCOMANDO = conjunto("go cargo mix dotnet deno swift flutter dart bazel zig sbt lein stack cabal meson xcodebuild");
const SUBCOMANDO = conjunto("test nextest bench vstest llvm-cov tarpaulin");
// The test is one of the targets.
const COM_ALVOS = conjunto("make gmake just task ninja rake rails gradle gradlew mvn mvnw ant nx turbo lerna ng moon composer grunt gulp poe invoke inv artisan");
const PACOTES = { npm: "--prefix -C -w --workspace", pnpm: "-C --dir --filter -F", yarn: "--cwd", bun: "--cwd --filter" };
const SHELLS = conjunto("sh bash zsh dash ksh fish cmd powershell pwsh");
const PALAVRAS = conjunto("if then elif else while until do ! {");
const ABRE = conjunto("if while until for case select"), FECHA = conjunto("fi done esac");
// What only wraps another command, and its options that take a value.
const EMBRULHOS = { env: "-u -C", "cross-env": "", time: "-o -f", timeout: "-k -s", nice: "-n", ionice: "-c -n", stdbuf: "-i -o -e", choom: "-n", nohup: "", exec: "-a", command: "", sudo: "-u -g", doas: "-u", xargs: "-n -P -I -L -d -s -E -a", npx: "-p --package", bunx: "", pnpx: "", caffeinate: "-t" };
// What runs another command after one of these words. The rest of the line is searched, because the options before it are many.
const RODA_OUTRO = conjunto("docker docker-compose podman kubectl uv poetry pipenv bundle hatch pdm rye mise asdf nix find fd ssh");
const DAI_EM_DIANTE = conjunto("run exec x -exec -execdir -c --command");
const SEM_CONTAINER = conjunto("uv poetry pipenv hatch pdm rye mise");
// Leaves the command running and returns.
const DESPRENDE = conjunto("setsid tmux screen start-process start daemonize");

const MAX_NIVEL = 6, MAX_PALAVRAS = 400;
const nomeDe = (p) => p.slice(p.lastIndexOf("/") + 1).toLowerCase().replace(/\.(?:exe|cmd|bat)$/, "");
const ehAtribuicao = (p) => /^\w+\+?=/.test(p);

// From the first word that is not an option (nor the value of one of `comValor`).
function semOpcoes(p, comValor = "") {
  const valores = conjunto(comValor);
  let i = 0;
  while (i < p.length && p[i].startsWith("-")) i += valores.has(p[i]) ? 2 : 1;
  return p.slice(i);
}

// The heredoc opened at `i` (`<<EOF`, `<<-'EOF'`), or null: its mark and the index after it.
function abreHeredoc(t, i) {
  if (t[i] !== "<" || t[i + 1] !== "<" || t[i + 2] === "<") return null;
  const re = /<<-?[ \t]*(["']?)([\w.-]+)\1/y;
  re.lastIndex = i;
  const h = re.exec(t);
  return h && { marca: h[2], depois: re.lastIndex };
}
// The body that starts at `inicio` goes to `fim`, and the line with the mark ends at `depois`.
function corpoDoHeredoc(t, inicio, marca) {
  for (let fim = inicio, depois; fim < t.length; fim = depois + 1) {
    const j = t.indexOf("\n", fim);
    depois = j < 0 ? t.length : j;
    if (t.slice(fim, depois).trim() === marca) return { fim, depois };
  }
  return { fim: t.length, depois: t.length };
}

// The end of a $( ... ) opened before `i`: the index of its `)`, or the end of the text. A heredoc in it may have loose quotes.
function fimDoParentese(t, i) {
  const heredocs = [];
  for (let fundo = 1; i < t.length; i++) {
    const c = t[i], h = abreHeredoc(t, i);
    if (h) { heredocs.push(h.marca); i = h.depois - 1; }
    else if (c === "\n") for (const m of heredocs.splice(0)) i = corpoDoHeredoc(t, i + 1, m).depois;
    else if (c === "\\") i++;
    else if (c === "'") { i = t.indexOf("'", i + 1); if (i < 0) return t.length; }
    else if (c === "(") fundo++;
    else if (c === ")" && --fundo === 0) return i;
  }
  return t.length;
}

// The simple commands of a shell text: [{ palavras, dentro, fundo }]. `dentro`: the texts of $(...), `...`, <(...) and of a heredoc given to a
// shell. `fundo`: what a loose `&` sends to the background, group and list included.
function partir(t) {
  const comandos = [], pilha = [], heredocs = [];
  let palavras = [], dentro = [], atual = null, descartar = false, lista = 0;
  const fecharPalavra = () => { if (atual !== null && !descartar) palavras.push(atual); if (atual !== null) descartar = false; atual = null; };
  const fechar = () => {
    fecharPalavra(); descartar = false;
    if (!palavras.length && !dentro.length) return;
    if (ABRE.has(palavras[0])) { pilha.push(lista); lista = comandos.length; }
    comandos.push({ palavras, dentro, fundo: false });
    if (FECHA.has(palavras[0])) lista = pilha.pop() ?? lista;
    palavras = []; dentro = [];
  };
  // `$(` or a backtick at `i`: keeps the text inside and returns the last index of it.
  const substituir = (i) => {
    const crase = t[i] === "`", inicio = crase ? i + 1 : i + 2;
    const j = crase ? t.indexOf("`", inicio) : fimDoParentese(t, inicio), fim = j < 0 ? t.length : j;
    dentro.push(t.slice(inicio, fim)); atual = `${atual ?? ""}$`;
    return fim;
  };
  for (let i = 0; i < t.length; i++) {
    const c = t[i], d = t[i + 1];
    if (c === "\\") {
      if (d === "\n") i++;
      else if (d === "\r" && t[i + 2] === "\n") i += 2;
      else if (/[\w.]/.test(d ?? "")) atual = `${atual ?? ""}/`; // a Windows path
      else { atual = (atual ?? "") + (d ?? ""); i++; }
    } else if (c === "'") {
      const j = t.indexOf("'", i + 1), fim = j < 0 ? t.length : j;
      atual = (atual ?? "") + t.slice(i + 1, fim); i = fim;
    } else if (c === "\"") {
      atual ??= "";
      for (i++; i < t.length && t[i] !== "\""; i++) {
        if (t[i] === "\\" && /["\\$`]/.test(t[i + 1] ?? "")) atual += t[++i];
        else if (t[i] === "`" || (t[i] === "$" && t[i + 1] === "(")) i = substituir(i);
        else atual += t[i];
      }
    } else if (c === "`" || (c === "$" && d === "(")) i = substituir(i);
    else if (c === "\n") {
      fechar(); lista = comandos.length;
      for (const h of heredocs.splice(0)) {
        const { fim, depois } = corpoDoHeredoc(t, i + 1, h.marca), dono = comandos[h.comando];
        if (dono && SHELLS.has(nomeDe(dono.palavras[0] ?? ""))) dono.dentro.push(t.slice(i + 1, fim));
        i = depois;
      }
    } else if (/\s/.test(c)) fecharPalavra();
    else if (c === "#" && atual === null) { const j = t.indexOf("\n", i); i = (j < 0 ? t.length : j) - 1; }
    else if ((c === "<" || c === ">") && d === "(") { const fim = fimDoParentese(t, i + 2); dentro.push(t.slice(i + 2, fim)); i = fim; }
    else if (c === "<" || c === ">") {
      const h = abreHeredoc(t, i);
      if (atual !== null && !/^\d+$/.test(atual)) fecharPalavra();
      atual = null;
      if (h) { heredocs.push({ marca: h.marca, comando: comandos.length }); i = h.depois - 1; continue; }
      while (/[<>&|]/.test(t[i + 1] ?? "")) i++;
      descartar = true; // the next word is the file
    } else if (c === "&" && d === "&") { fechar(); i++; }
    else if (c === "&" && d === ">") { /* `&>`: the redirection comes next */ }
    else if (c === "&") { fechar(); for (let k = lista; k < comandos.length; k++) comandos[k].fundo = true; lista = comandos.length; }
    else if (c === "|") { fechar(); if (d === "|" || d === "&") i++; }
    else if (c === ";") { fechar(); lista = comandos.length; }
    else if (c === "(" || (c === "{" && atual === null && /\s/.test(d ?? ""))) { fechar(); pilha.push(lista); lista = comandos.length; }
    else if (c === ")" || (c === "}" && atual === null && !palavras.length)) { fechar(); lista = pilha.pop() ?? lista; }
    else atual = (atual ?? "") + c;
  }
  fechar();
  return comandos;
}

// One entry per test found in the text: true for the one that goes to the background.
function testesDoTexto(texto, nivel = 0) {
  if (nivel > MAX_NIVEL) return [];
  return partir(texto).flatMap(({ palavras, dentro, fundo }) =>
    [...dentro.flatMap((d) => testesDoTexto(d, nivel + 1)), ...testesDasPalavras(palavras.slice(0, MAX_PALAVRAS), nivel)].map((f) => f || fundo));
}

// `procurar`: false inside a search through the rest of the line, which already tries every word.
function testesDasPalavras(p, nivel, procurar = true) {
  const noResto = (i) => { for (let j = i; j < p.length; j++) { const r = testesDasPalavras(p.slice(j), nivel, false); if (r.length) return r; } return []; };
  for (;;) {
    let i = 0;
    while (i < p.length && (PALAVRAS.has(p[i]) || ehAtribuicao(p[i]))) i++;
    p = p.slice(i);
    if (!p.length) return [];
    const nome = nomeDe(p[0]);
    if (DESPRENDE.has(nome)) {
      const achou = p.slice(1).some((x) => /\s/.test(x) && testesDoTexto(x, nivel + 1).length) || (procurar && noResto(1).length);
      return achou ? [true] : [];
    }
    if (nome === "eval") return testesDoTexto(p.slice(1).join(" "), nivel + 1);
    if (SHELLS.has(nome)) {
      const c = p.findIndex((x, k) => k > 0 && /^(?:-\w*c|-command|\/c)$/i.test(x));
      if (c > 0) return testesDoTexto(p.slice(c + 1).join(" "), nivel + 1);
      return ARQUIVO.test(semOpcoes(p.slice(1), "-o")[0] ?? "") ? [false] : [];
    }
    if (Object.hasOwn(EMBRULHOS, nome)) {
      if (nome === "command" && /^-[vV]$/.test(p[1] ?? "")) return [];
      p = semOpcoes(p.slice(1), EMBRULHOS[nome]);
      while (p.length && (ehAtribuicao(p[0]) || /^\d+(?:\.\d+)?[smhd]?$/.test(p[0]))) p = p.slice(1);
      continue;
    }
    if (RODA_OUTRO.has(nome)) {
      const c = nome === "ssh" ? 1 : p.findIndex((x, k) => k > 0 && DAI_EM_DIANTE.has(x));
      if (c < 1) return [];
      if (SEM_CONTAINER.has(nome) && NOME.test(semOpcoes(p.slice(c + 1))[0] ?? "")) return [false];
      return procurar ? noResto(c + 1) : [];
    }
    const outro = programa(nome, p);
    if (Array.isArray(outro)) { p = outro; continue; }
    return outro ? [false] : [];
  }
}

// true or false; or the words of the command this one opens, to look at them again (always shorter or already with the runner's name).
function programa(nome, p) {
  const args = p.slice(1);
  if (args.some((a) => a === "--version" || a === "--help" || a === "-h")) return false;
  if (RODADORES.has(nome) || NAVEGADOR.test(nome)) return true;
  if (Object.hasOwn(LEVES, nome)) return args.length > 0 && !LEVES[nome].has(args[0]);
  if (nome === "coverage") return args[0] === "run";
  if (Object.hasOwn(PACOTES, nome)) return pacote(nome, semOpcoes(args, PACOTES[nome]));
  if (/^(?:node|tsx|ts-node|electron|ruby|php|perl|(?:python|pypy)[\d.]*|py)$/.test(nome)) return interpretador(nome, args);
  if (COM_SUBCOMANDO.has(nome)) {
    if (nome === "xcodebuild") return args.includes("test");
    const [sub, alvo] = semOpcoes(args.filter((a) => !a.startsWith("+")));
    return SUBCOMANDO.has(sub) || (nome === "deno" && ((sub === "task" && NOME.test(alvo ?? "")) || (sub === "run" && args.some((a) => ARQUIVO.test(a) && !a.startsWith("-")))));
  }
  if (COM_ALVOS.has(nome)) {
    const maven = /^mvnw?$/.test(nome), gradle = /^gradlew?$/.test(nome);
    const alvos = args.filter((a, i) => !a.startsWith("-") && !ehAtribuicao(a) && !/^(?:-C|-f|--file|-x|-p)$/.test(args[i - 1] ?? ""));
    // Maven and Gradle also test on the way to these targets, unless told not to.
    const semTeste = args.some((a, i) => /^-D(?:skipTests|maven\.test\.skip)/.test(a) || (a === "test" && args[i - 1] === "-x"));
    return !semTeste && alvos.some((a) => NOME.test(a) || (maven && /^(?:package|install|deploy)$/.test(a)) || (gradle && /(?:^|:)build$/.test(a)));
  }
  return (p[0].includes("/") || /\.(?:sh|ps1|bat)$/i.test(p[0])) && ARQUIVO.test(p[0]);
}

function pacote(nome, [sub = "", ...resto]) {
  if (/^(?:test|t|tst|it|cit|install-test|install-ci-test)$/.test(sub)) return true;
  if (/^(?:run|run-script|rum|urn)$/.test(sub)) { const [script = ""] = semOpcoes(resto); return NOME.test(script) || (nome === "bun" && ARQUIVO.test(script)); }
  if (/^(?:exec|dlx|x)$/.test(sub)) return semOpcoes(resto, "-p --package");
  if (sub === "workspaces") return resto.some((a) => NOME.test(a));
  if (sub === "workspace") return [nome, ...resto.slice(1)];
  if (nome === "npm" || /^(?:ci|add|install|i|remove|rm|why|info|link|up|update|upgrade|create|init|pack|publish)$/.test(sub)) return false;
  // yarn, pnpm and bun run a script or a package binary by its bare name.
  return NOME.test(sub) || (nome === "bun" && ARQUIVO.test(sub)) || [sub, ...resto];
}

function interpretador(nome, args) {
  if (args.includes("--test")) return true;
  const m = args.indexOf("-m");
  if (/^py/.test(nome) && m >= 0 && args.slice(0, m).every((a) => a.startsWith("-"))) return args.slice(m + 1);
  const [script = "", ...resto] = semOpcoes(args, "--import -r --require --loader --experimental-loader --conditions -C -W -X -I -d");
  if (!script || args.some((a) => /^(?:-e|-c|--eval|-p|--print|--check)$/.test(a) && args.indexOf(a) < args.indexOf(script))) return false;
  const doPacote = /node_modules\/(?:\.bin\/)?(@playwright\/test|[\w-]+)/.exec(script)?.[1]?.replace("@playwright/test", "playwright");
  const rodador = [doPacote, nomeDe(script)].find((n) => n && (RODADORES.has(n) || Object.hasOwn(LEVES, n)));
  if (rodador) return [rodador, ...resto];
  if (/^(?:manage\.py|artisan|rails|rake)$/.test(nomeDe(script))) return NOME.test(resto[0] ?? "");
  return ARQUIVO.test(script);
}

const COM_TERMINAL = conjunto("Bash PowerShell Monitor");
const testesDaChamada = (ferramenta, entrada) => (COM_TERMINAL.has(ferramenta) && typeof entrada?.command === "string" ? testesDoTexto(entrada.command) : []);

// The Playwright MCP, whatever name the session gave it. Closing is not heavy: it ends the weight.
export const ehNavegadorDaEtapa = (ferramenta) => /^mcp__.+__browser_\w+$/.test(String(ferramenta ?? ""));
export const fechaONavegador = (ferramenta) => /^mcp__.+__browser_close$/.test(String(ferramenta ?? ""));
export const ehComandoPesado = (ferramenta, entrada) => (ehNavegadorDaEtapa(ferramenta) ? !fechaONavegador(ferramenta) : testesDaChamada(ferramenta, entrada).length > 0);
// Monitor always runs in the background.
export function testeEmSegundoPlano(ferramenta, entrada) {
  const testes = testesDaChamada(ferramenta, entrada);
  return testes.length > 0 && (ferramenta === "Monitor" || entrada.run_in_background === true || testes.some(Boolean));
}
