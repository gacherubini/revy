# Revy Agents in a container. Guide: docs/docker.md
# The official image binary carries a file permission (open low port) that an unprivileged container refuses to
# execute, and Docker does not need. Copying strips it.
FROM caddy:2.11.9-alpine AS caddy
RUN cp /usr/bin/caddy /caddy

FROM cloudflare/cloudflared:2026.12.2 AS cloudflared

FROM node:24-bookworm-slim

# pg_dump must be of the server version (16), and Debian 12 only brings 15.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl \
 && curl -fsSL -o /usr/share/keyrings/pgdg.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc \
 && echo "deb [signed-by=/usr/share/keyrings/pgdg.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && curl -fsSL -o /usr/share/keyrings/github-cli.gpg https://cli.github.com/packages/githubcli-archive-keyring.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/github-cli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh git jq novnc postgresql-client-16 procps python3 python3-venv ripgrep tzdata websockify x11vnc xvfb \
 && mkdir -p -m 1777 /tmp/.X11-unix \
 && rm -rf /var/lib/apt/lists/*

# Volumes are born with these folders' owner. The engine belongs to the user because OpenClaw and logos write inside it.
RUN usermod --login revy --home /home/revy --move-home node \
 && groupmod --new-name revy node \
 && mkdir -p /app /segredos /backups /ms-playwright \
 && chown revy:revy /app /segredos /backups

ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
WORKDIR /app
COPY --from=caddy /caddy /usr/local/bin/caddy
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
USER revy

COPY --chown=revy:revy package.json package-lock.json ./
RUN npm ci --omit=dev --no-fund --no-audit --cache /tmp/npm && rm -rf /tmp/npm

USER root
RUN node node_modules/playwright-core/cli.js install --with-deps chromium && rm -rf /var/lib/apt/lists/* /tmp/*
USER revy

# Only what the OpenClaw installer imports: touching the rest of the engine does not download it again.
COPY --chown=revy:revy ops/common ops/common
COPY --chown=revy:revy ops/operations/install-runtime.mjs ops/operations/
RUN npm_config_cache=/tmp/npm node -e "import('/app/ops/operations/install-runtime.mjs').then((m) => console.log(m.instalarRuntime()))" && rm -rf /tmp/npm

COPY --chown=revy:revy . .
# --chmod: a commit made on Windows loses execute permission, and without it the container does not start.
COPY --chmod=755 ops/docker/revy ops/docker/chromium-revy /usr/local/bin/
COPY ops/docker/Caddyfile /etc/caddy/Caddyfile
# No --chown: this folder is root's, and its being in it proves the ticket to the dashboard (site/server/ticket.mjs).
COPY ops/docker/signin.mjs /var/lib/revy/

ENV NODE_ENV=production \
    BRAIN_MOTOR=/app \
    BRAIN_WORKSPACE=/home/revy/brain \
    BRAIN_SUPERVISOR=docker \
    CHROME_PATH=/usr/local/bin/chromium-revy \
    PAINEL_HOST=0.0.0.0 \
    TZ=America/Sao_Paulo
EXPOSE 8787 8788
ENTRYPOINT ["revy"]
CMD ["subir"]
