#!/usr/bin/env bash
# Guarda en el cajón `whatsapp` de la bóveda las dos llaves que da Meta, con dotrino-env: se
# teclean sin verse, se sellan aquí y no quedan ni en el historial ni en el disco.
set -euo pipefail
cd "$(dirname "$0")/.."
PATH="$HOME/.nvm/versions/node/v22.23.1/bin:$PATH"
read -rsp 'Token permanente de WhatsApp: ' token; echo
read -rsp 'App secret: ' secret; echo
[ -n "$token" ] && [ -n "$secret" ] || { echo 'Faltan datos: no se guardó nada.' >&2; exit 1; }
printf 'WHATSAPP_TOKEN=%s\nWHATSAPP_APP_SECRET=%s\n' "$token" "$secret" | cat | node_modules/.bin/dotrino-env import /dev/stdin --ns whatsapp
