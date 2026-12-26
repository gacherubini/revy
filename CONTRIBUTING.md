# Contributing

**English is the language of this project.** Write new code, names, comments, docs, issues and pull requests in English.

The project started in Portuguese and is moving to English in stages. [Issue #81](https://github.com/gacherubini/revy-agents/issues/81) shows what is done, what is left and the
parts you can take. If your English isn't good, write simply: we will ask when something isn't clear.

## Before you write code

For anything bigger than a fix, open an issue first and say what you want to change. [AGENTS.md](AGENTS.md) has the folder
map and the rules the tests enforce. The [glossary](docs/en/glossary.md) translates the Portuguese names in the code.

## Run it

```sh
npm ci
npm run teste                              # only the tests your change can break (needs Docker); deletes the temporary files they leave
node --test ops/common/client.test.mjs     # one file at a time while you work
npm run skills:teste                       # the skills in templates/ are well formed
```

You need Node 24. Tests that need Postgres, like most of `ops/pipeline/`, skip themselves unless `BRAIN_DB_URL_TESTE` points to
a test database, and screen tests skip themselves without Chrome. Look at the `skipped` count: all skipped means nothing was
checked. To see your change in the dashboard, use `docker compose up -d --build`.

Screen tests look for Chrome or Edge in the usual install folders: `Program Files` and your user folder on Windows,
`/Applications` on macOS, `/usr/bin` and `/snap/bin` on Linux (Chrome or Chromium). If yours is somewhere else, set
`CHROME_PATH`, which is checked first:

```sh
CHROME_PATH=/path/to/chrome node --test site/server/monitor-layout.test.mjs
```

In PowerShell:

```powershell
$env:CHROME_PATH = "C:\path\to\chrome.exe"
node --test site/server/monitor-layout.test.mjs
```

With a browser found, that test reports `skipped 0`. A passing run with skipped screen tests has not checked the screens.

## Pull requests

- One subject per pull request. Say what changes for the person using it and how you checked it.
- Write or adjust the `*.test.mjs` next to the file you changed.
- Commit subjects are short, in English, in the imperative.
- Never put a real name, phone number, email address or key in code, tests or screenshots. Use invented people and
  `@exemplo.invalid`.

## Text on screen

This is the one exception for now, until its stage in issue #81 is done. Write the sentence in Portuguese in the code, inside `tx('...')`, and add its English version to
`site/public/languages/en.mjs`. Messages from the server go in `site/server/language-en.mjs`. If you don't write Portuguese,
send the English text in the pull request and a maintainer will add the rest.

By contributing, you agree that your contribution is licensed under the [MIT license](LICENSE).
