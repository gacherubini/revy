import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ehComandoPesado, ehNavegadorDaEtapa, fechaONavegador, testeEmSegundoPlano } from './heavy-command.mjs';

const bash = (command, extra = {}) => ehComandoPesado('Bash', { command, ...extra });

const TESTES = [
  // The languages the pipeline knows (programming-languages.mjs).
  'npm test', 'npm t', 'npm run test', 'npm run test:unit -- --watch=false', 'npm --prefix site test', 'npm test -w pacote', 'npm run e2e', 'npm run check', 'npm run-script test:ci',
  'yarn test', 'yarn run test:ci', 'yarn workspace app test', 'pnpm test', 'pnpm --filter app test', 'pnpm -r run test', 'bun test', 'bun run test', 'pnpm exec vitest run', 'npm exec -- jest',
  'node --test', 'node --test --test-concurrency=2 ops/a.test.mjs', 'node --import tsx --test src/a.ts', 'node ops/a.test.mjs', 'node scripts/run-tests.mjs', 'tsx src/a.spec.ts', 'node node_modules/.bin/jest', 'node node_modules/vitest/vitest.mjs run',
  'npx jest', 'npx --yes vitest run', 'bunx vitest', 'npx mocha', './node_modules/.bin/jest a',
  'npx playwright test', 'playwright test --headed', 'npx playwright screenshot http://x a.png', 'yarn playwright test', 'python -m playwright codegen', 'npx cypress run',
  'pytest', 'pytest -q tests/a.py::b', '.venv/bin/python -m pytest', 'python3 -m unittest discover', 'python manage.py test', 'uv run --no-sync --with pytest python -m pytest', 'poetry run pytest', 'tox -e py312', 'nox -s tests', 'coverage run -m pytest', 'python tests/test_a.py', '.venv\\\\Scripts\\\\python.exe -m pytest',
  'go test ./...', 'cargo test --no-fail-fast', 'cargo +nightly nextest run', 'composer run-script test', 'composer test', 'php vendor/bin/phpunit', 'php artisan test', 'vendor/bin/pest',
  'bundle exec rspec', 'bundle exec rails test', 'bin/rails test', 'bundle exec rake test', 'rake spec', './mvnw -B test', 'mvn verify', './gradlew :app:test --no-daemon', 'gradle check', 'dotnet test "a.sln" --nologo', 'mix test', 'deno test --allow-all', 'deno task test', 'swift test', 'flutter test',
  'make test', 'make -C api test-unit', 'just test', 'npx turbo run test', 'npx nx run app:test', 'nx affected -t test',
  'bash tests/run.sh', './test.sh', 'sh scripts/e2e.sh', 'bats tests',
  // Compound and wrapped.
  'cd site && npm test', 'npm run build && npm test 2>&1 | tail -20', 'npm run lint; npm test', 'CI=1 NODE_ENV=test npm test', 'env CI=1 npm test', 'timeout -k 5 600 npm test', 'time npm test', 'nice -n 10 node --test', '(cd api && go test ./...)', '{ npm test; }',
  'bash -c "npm test"', "sh -lc 'cd x && npm test'", 'eval "npm test"', 'out=$(npm test 2>&1); echo $out', 'echo "$(npm test)"', 'echo `npm test`', 'for f in *.test.mjs; do node --test "$f"; done', 'if npm test; then echo ok; fi', '! npm test', 'find . -name "*.test.mjs" -exec node --test {} +', 'ls *.test.mjs | xargs -n 1 node --test',
  'npm \\\n  test', 'cat <<EOF > a.txt\noi\nEOF\nnpm test', 'bash <<EOF\nnpm test\nEOF', 'docker compose exec -T api npm test', 'docker compose run --rm web pytest', 'cmd /c npm test', 'pwsh -Command "npm test"',
  'git commit -m "$(cat <<\'EOF\'\ndon\'t (x\nEOF\n)" && npm test', 'google-chrome --headless --screenshot http://localhost:3000', 'chromium --headless --dump-dom x', '"npm" "test"', 'npm te"st"',
];
const OUTROS = [
  '', 'ls', 'ls tests', 'cat ops/a.test.mjs', 'sed -n 1,20p tests/a.py', 'grep -rn "npm test" .', "rg 'node --test' docs", 'git commit -m "npm test passes; go test too"', 'git diff -- a.test.mjs', 'git log --grep test && git status',
  'echo "rode npm test depois"', "printf '%s' 'npm test'", '# npm test\nls', 'ls # npm test', 'cat <<EOF > a.md\nnpm test\nEOF', "cat > a.sh <<'FIM'\nnpm test\nFIM\nls",
  'git commit -m "$(cat <<\'EOF\'\ndon\'t\nnpm test\nEOF\n)" && git status', 'test -f package.json', '[ -d tests ] && ls', 'mkdir -p tests', 'rm tests/a.py', 'touch a.test.mjs', 'which jest', 'command -v pytest',
  'npm ci', 'npm install', 'npm install -D vitest', 'npm i test', 'npm run build', 'npm run dev', 'npm start', 'npm view jest', 'yarn add jest', 'yarn', 'pnpm install',
  'node server.mjs', 'node --check a.mjs', 'node -e "console.log(1)"', 'node ops/latest.mjs', 'npx tsc --noEmit', 'npx eslint .', 'npx prettier --check a.test.mjs',
  'npx playwright install chromium', 'npx playwright --version', 'jest --version', 'pytest --help', 'pip install pytest', 'python -m pip install pytest', 'python -m venv .venv', 'uv add pytest', 'python app.py',
  'go build ./...', 'go vet ./...', 'cargo build', 'cargo add teste', 'composer install', 'dotnet build', 'mix deps.get', 'make build', 'make -C tests build', 'mvn -DskipTests package', 'docker compose up -d', 'curl http://localhost:3000/test', 'gh run view 1 --log',
  'node /x/node_modules/@playwright/mcp/cli.js --cdp-endpoint http://127.0.0.1:9222',
];

test('commands that are a test, alone, compound and wrapped', () => {
  for (const c of TESTES) assert.equal(bash(c.replaceAll('\\\\', '\\')), true, c);
});
test('commands that are not a test, even when they talk about one', () => {
  for (const c of OUTROS) assert.equal(bash(c), false, c);
});
test('PowerShell and Monitor count like Bash; other tools never', () => {
  assert.equal(ehComandoPesado('PowerShell', { command: 'Set-Location x; npm test' }), true);
  assert.equal(ehComandoPesado('PowerShell', { command: '& npm.cmd test' }), true);
  assert.equal(ehComandoPesado('Monitor', { command: 'npm test' }), true);
  for (const f of ['Read', 'Edit', 'Agent', 'mcp__brain__buscar', undefined, null]) assert.equal(ehComandoPesado(f, { command: 'npm test' }), false, String(f));
  for (const e of [undefined, null, {}, { command: 3 }, { command: null }]) assert.equal(ehComandoPesado('Bash', e), false);
});
test('browser: every action is heavy except closing it', () => {
  for (const f of ['mcp__navegador__browser_navigate', 'mcp__navegador__browser_take_screenshot', 'mcp__playwright-chrome__browser_click']) {
    assert.equal(ehComandoPesado(f, {}), true, f);
    assert.equal(ehNavegadorDaEtapa(f), true, f);
  }
  assert.equal(ehComandoPesado('mcp__navegador__browser_close', {}), false);
  assert.equal(fechaONavegador('mcp__navegador__browser_close'), true);
  assert.equal(fechaONavegador('mcp__navegador__browser_tabs'), false);
  assert.equal(ehNavegadorDaEtapa('Bash'), false);
});
test('a test sent to the background is recognized; the app in the background is not', () => {
  for (const command of ['npm test &', 'npm test > a.log 2>&1 &', 'cd x && npm test &', '(npm test) &', '(cd x; npm test; echo fim) > a.log &', '{ npm test; } &', 'npm test && echo ok &', 'nohup npm test &', 'npm test & wait', 'bash -c "npm test &"', 'bash -c "npm test" &', 'setsid -f npm test', 'tmux new -d "npm test"', 'screen -dmS x npm test', 'Start-Process npm test'])
    assert.equal(testeEmSegundoPlano('Bash', { command }), true, command);
  for (const command of ['npm test', 'npm test 2>&1 | tail', 'npm test &> a.log', 'npm test >& a.log', 'npm test |& tail', 'npm start & npx playwright test', 'npm test; npm start &', 'npm test && (npm start &)', 'npm start &'])
    assert.equal(testeEmSegundoPlano('Bash', { command }), false, command);
  assert.equal(testeEmSegundoPlano('Bash', { command: 'npm test', run_in_background: true }), true);
  assert.equal(testeEmSegundoPlano('Bash', { command: 'npm start', run_in_background: true }), false);
  assert.equal(testeEmSegundoPlano('Monitor', { command: 'npm test' }), true, 'Monitor sempre roda em segundo plano');
  assert.equal(testeEmSegundoPlano('mcp__navegador__browser_click', {}), false);
});
test('odd text neither throws nor takes long', () => {
  for (const c of ['"', "'", '`', '$(', '$(npm test', '((((', '))))', '<<', '<<EOF', 'cat <<EOF\nnpm test', '\\', '&&&&', ';;;', '}{', '$((1+2))', '${x:-$(npm test)}', '\u0000']) assert.equal(typeof bash(c), 'boolean', c);
  assert.equal(bash('$(npm test'), true);
  const inicio = Date.now();
  bash('$('.repeat(5000)); bash('('.repeat(50_000)); bash('bash -c "'.repeat(3000)); bash('timeout '.repeat(5000)); bash('a'.repeat(300_000)); bash('eval "$(eval '.repeat(500)); bash('cat <<A\n'.repeat(5000)); bash('$(cat <<A\n'.repeat(2000));
  assert.ok(Date.now() - inicio < 3000, `${Date.now() - inicio} ms`);
});
