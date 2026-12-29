#!/usr/bin/env bash
# Start a local test instance. Do not expose this stack to other users.
set -euo pipefail

scriptDir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd -- "$scriptDir/.."
for dependency in docker openssl; do
  command -v "$dependency" >/dev/null || {
    printf 'Fehlendes Programm: %s\n' "$dependency" >&2
    exit 1
  }
done
docker compose version >/dev/null
docker info >/dev/null

if [[ ! -f package.json || ! -f yarn.lock || ! -f server/env.ts ]] || ! grep -q 'ENABLE_MULTI_WORKSPACE' server/env.ts; then
  printf '%s\n' "Der angepasste Outline-Quellcode fehlt. Start abgebrochen." >&2
  exit 1
fi

cd -- "$scriptDir"
unset MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD
if [[ -L .env ]]; then
  printf '%s\n' "Die lokale .env darf kein symbolischer Link sein." >&2
  exit 1
fi
if [[ ! -e .env ]]; then
  (
    umask 077
    tmpFile="$(mktemp .env.XXXXXXXX)"
    trap 'rm -f -- "$tmpFile"' EXIT
    for secretName in MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD; do
      secretValue="$(openssl rand -hex 32)"
      printf '%s=%s\n' "$secretName" "$secretValue" >> "$tmpFile"
    done
    ln "$tmpFile" .env
  )
fi
chmod 600 .env
composeCmd=(docker compose --project-name outline-mw-test --env-file .env --file compose.yaml)
"${composeCmd[@]}" config --quiet
printf '%s\n' "Lokaler Testaufbau. Der erste Build kann einige Minuten dauern."
if ! "${composeCmd[@]}" up --build --detach --wait --wait-timeout 300; then
  printf '%s\n' "Start fehlgeschlagen. Prüfe die Build-Ausgabe und, falls vorhanden, die Container-Logs." >&2
  "${composeCmd[@]}" ps --all >&2 || true
  exit 1
fi
bash ./check.sh
cat <<'HELP'

Outline   http://app.outline.localhost:3010
Mailpit   http://127.0.0.1:8025

Erste Anmeldung im Browser mit einem Testnamen (z. B. Alpha) und admin@example.com.
Anschließend oben links den zweiten Workspace anlegen (z. B. Bravo).
Für eine automatische Ersteinrichtung vor dem Öffnen im Browser
bash multi-workspace/check.sh --init

Nur Testdaten verwenden. Alle lokalen Benutzer können die Testmails lesen.
Beenden im Projektverzeichnis
docker compose --env-file multi-workspace/.env -f multi-workspace/compose.yaml down
HELP
