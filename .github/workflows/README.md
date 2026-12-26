# Workflows

| File | What it does | When it runs |
| --- | --- | --- |
| `image.yml` | Builds the Docker image for amd64 and arm64, starts it from scratch with `ops/docker/verify.sh` and, only if that passes, publishes it to `ghcr.io/<owner>/revy` | Off by default. With the repository variable `PUBLICAR_IMAGEM` set to `sim`, on every push to `main` of a public repository. Pull requests that change the file, and **Run workflow**, build and check without publishing on other branches |
| `testes.yml` | Runs the whole suite in six parallel parts, browser tests included, with a Postgres. `tests` is green only if every part is: require that one in the branch rules. No secrets, read-only | Every pull request, forks included, and every push to `main`. GitHub asks a maintainer to approve the run for first-time contributors |
| `nightly-suite.yml` | Runs the test suite with a Postgres. Monday to Saturday without the tests that open a browser; on Sunday, all of it | Every night at 06:00 UTC, skipped when `main` hasn't changed since the last green run. **Run workflow** lets you pick the mode |
| `desktop-release.yml` | Builds the Windows and Mac installers and publishes them | Tags `desktop-v*`. It needs a `RELEASES_TOKEN` secret, so it does nothing useful in a fork |
| `mac-local-test.yml` | Builds the Mac installers and checks local mode end to end on Apple Silicon and Intel, including reopening the app and keeping local data. Uploads test artifacts, but does not publish a release | **Run workflow**, or pushes to `mac-local` |
| `linux-update-test.yml` | On a clean Linux with real systemd services, installs the last version with the Portuguese folder names (`e1b78ee9`), creates data, updates to the commit being tested without extra commands, checks services, dashboard and data, restarts everything and checks again. `computer` updates with `--atualizar`; `server`, with the automatic deploy. A red run shows what the services wrote. No secrets, read-only | Pull requests and pushes to `main` that change what an installation runs (`ops/`, `site/`, templates, skills, `compose.yml`, dependencies), tests aside, and **Run workflow**. About 15 to 40 minutes, because the automatic deploy waits 10 before applying |
| `windows-update-test.yml` | Normally tests updating the installed Windows app from the published version to a new installer, built from the branch or taken from a `desktop-release` run. Can also test interruption and database recovery; does not publish a release | **Run workflow** only |

What `linux-update-test.yml` can't rehearse on GitHub, and why:

- Turning the machine off and on: the run would end with it. It restarts the account's whole systemd instead, so only what is enabled comes back; the kernel and Docker stay up.
- The deploy that waits for green tests (`esperarTestes`): it asks GitHub, with an account, about the tests of the very commit still being tested. `ops/operations/handover.test.mjs` covers it with a fake answer.
- The cleanup of the old files a day after the update: the run would have to last a day. The same test file covers it with a fake clock.
- Telegram, WhatsApp, the tunnel and answers from a model: they need real accounts. The services run without them.

It goes away together with `ops/operations/handover.mjs`.

GitHub turns off scheduled workflows in forks: enable them in the **Actions** tab if you want the nightly suite.
The package `image.yml` creates starts out private; the owner makes it public once, in the package settings.
Read [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md#docker-image) first: the image contains Google Chrome and Widevine,
which can't be redistributed without permission. Leave `PUBLICAR_IMAGEM` unset unless you have sorted that out.
