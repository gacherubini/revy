#!/usr/bin/env bash
# Bridge to see and control the brain browser from the browser: x11vnc mirrors the virtual screen
# (Xvfb :99, `xvfb` service) and websockify serves noVNC on 127.0.0.1:6080. Listens only on
# localhost; outside access goes through a tunnel, never open. The password is drawn on every start, and only the dashboard delivers it, to the
# owner: another machine user, or a site open in the browser itself, does not get in through the port. If either falls, the script exits and
# systemd (Restart=always) starts both again.
set -euo pipefail

# The two services start together: without the screen ready x11vnc exits at once.
for _ in $(seq 50); do [ -S /tmp/.X11-unix/X99 ] && break; sleep 0.1; done
senha="${BRAIN_WORKSPACE:-$PWD}/estado/conexoes/tela-senha"
mkdir -p "$(dirname "$senha")"
# VNC only looks at the first 8 characters.
(umask 077; head -c 6 /dev/urandom | base64 > "$senha.novo"; mv "$senha.novo" "$senha")
x11vnc -display :99 -localhost -forever -passwdfile "$senha" &
websockify --web /usr/share/novnc 127.0.0.1:6080 localhost:5900 &

trap 'kill $(jobs -p) 2>/dev/null || true' EXIT
trap 'exit 143' TERM INT
wait -n
