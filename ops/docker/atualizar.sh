#!/bin/sh
# Updates the Docker Revy, on the machine (not inside the container): code, image, backup and start. Works by hand or in cron:
#   30 4 * * * /engine/folder/ops/docker/atualizar.sh >> "$HOME/revy-atualizar.log" 2>&1
# It stays outside the container on purpose: updating from inside would ask for the Docker socket. Guide: docs/docker.md.
set -eu
PATH="$PATH:/usr/local/bin" # Mac's Docker, which cron does not find
cd "$(dirname "$0")/../.."
# Without this each build comes out with another identity even with nothing new (the attestation carries the time), and Revy would restart every night.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

# Each sentence comes in both languages; the .env REVY_IDIOMA counts, as at install; without it, English.
idioma=en
if grep -Eq '^REVY_IDIOMA=["'"'"']?pt' .env 2> /dev/null; then idioma=pt; fi
fala() { if [ "$idioma" = pt ]; then echo "$(date '+%F %T') $1"; else echo "$(date '+%F %T') $2"; fi; }
parar() { fala "$1" "$2" >&2; exit 1; }
dizer() { fala "$1" "$2"; }
# In a function: git swaps this file midway, and this way sh has already read all of it.
atualizar() {
  container=$(docker compose ps -q revy) || parar "o Docker não respondeu; nada mudou" \
      "Docker did not answer; nothing changed"
  if [ -z "$container" ]; then dizer "o Revy Agents está parado; não mexi em nada" \
      "Revy Agents is stopped; nothing was changed"; exit 0; fi
  antes=$(docker inspect -f '{{.Image}}' "$container")

  git pull -q --ff-only || parar "não consegui trazer o código novo; nada mudou. Se você editou arquivos do motor, veja com git status" \
      "couldn't bring the new code; nothing changed. If you edited files in the engine, check with git status"

  imagem=$(docker compose config --images preparar)
  if [ "$imagem" = revy:local ]; then docker compose build -q || parar "a imagem nova não montou; o Revy Agents segue na versão de antes" \
      "the new image did not build; Revy Agents stays on the previous version"
  else docker compose pull -q || parar "não baixei a imagem nova; o Revy Agents segue na versão de antes" \
      "couldn't download the new image; Revy Agents stays on the previous version"; fi
  depois=$(docker image inspect -f '{{.Id}}' "$imagem")

  # Database migrations only go forward: the way back is this backup.
  # With Revy broken there is nothing to keep: it would fail, or cover today's good backup.
  if [ "$antes" != "$depois" ] && [ "$(docker inspect -f '{{.State.Health.Status}}' "$container")" != healthy ]; then
    dizer "a versão de agora não está respondendo: sigo sem backup novo, e o último continua guardado" \
      "the current version is not answering: continuing without a new backup; the last one is still kept"
  elif [ "$antes" != "$depois" ]; then
    docker compose exec -T revy revy backup || parar "o backup falhou, então não atualizei; o Revy Agents segue na versão de antes" \
      "the backup failed, so nothing was updated; Revy Agents stays on the previous version"
  fi
  docker compose up -d --wait --wait-timeout 600 || parar "o Revy Agents não ficou de pé depois da atualização; veja: docker compose logs revy" \
      "Revy Agents did not come up after the update; see: docker compose logs revy"
  if [ "$antes" = "$depois" ]; then dizer "já estava na última versão" \
      "already on the latest version"; exit 0; fi
  docker image rm "$antes" > /dev/null 2>&1 || true # another installation on this machine may be using it
  dizer "Revy Agents atualizado" \
      "Revy Agents updated"
  exit 0
}
atualizar
