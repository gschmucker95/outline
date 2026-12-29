#!/usr/bin/env bash
# Prepare a new Dockge stack. No secrets are passed on the command line.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
domainName="${1:-}"
proxyNetwork="${2:-outline-mw-proxy}"
if [[ -z "$domainName" || $# -gt 2 ]]; then
  printf '%s\n' 'Aufruf  bash setup.sh wiki.example.org [Docker-Netzwerk]' >&2
  exit 2
fi
domainName="${domainName,,}"
labelPattern='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
if [[ ! "$domainName" =~ ^($labelPattern\.)+[a-z]{2,63}$ || ${#domainName} -gt 189 ]]; then
  echo 'Basisdomain als DNS-Namen ohne https, Pfad, Port, Platzhalter oder abschließenden Punkt angeben.' >&2
  exit 2
fi
if [[ ! "$proxyNetwork" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ || "$proxyNetwork" =~ ^(host|none|bridge)$ ]]; then
  echo 'Ein eigenes Docker-Netzwerk für Outline und den Proxy verwenden.' >&2
  exit 2
fi
if [[ -e .env || -L .env ]]; then
  echo 'Die vorhandene .env bleibt unverändert. Keine neuen Schlüssel erzeugt.' >&2
  exit 1
fi
if [[ ! -f compose.yaml ]]; then
  echo 'Die Datei compose.yaml fehlt.' >&2
  exit 1
fi
docker compose version >/dev/null
docker info >/dev/null
command -v openssl >/dev/null
tmpFile="$(mktemp .env.XXXXXXXX)"
trap 'rm -f -- "$tmpFile"' EXIT
{
  printf 'MW_DOMAIN=%s\nMW_PROXY_NETWORK=%s\nMW_MAILPIT_PORT=18025\n' "$domainName" "$proxyNetwork"
  for secretName in MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD; do
    secretValue="$(openssl rand -hex 32)"
    printf '%s=%s\n' "$secretName" "$secretValue"
  done
  printf '%s\n' 'MW_SMTP_HOST=mailpit' 'MW_SMTP_PORT=1025' 'MW_SMTP_FROM_EMAIL=outline@example.com' \
    'MW_SMTP_SECURE=false' 'MW_SMTP_DISABLE_STARTTLS=true' 'MW_SMTP_USERNAME=' 'MW_SMTP_PASSWORD='
} > "$tmpFile"
docker compose --env-file "$tmpFile" -f compose.yaml config --quiet
if ! docker network inspect "$proxyNetwork" >/dev/null 2>&1; then
  docker network create --driver bridge "$proxyNetwork" >/dev/null
fi
ln "$tmpFile" .env
printf 'Stack vorbereitet. Startseite https://app.%s\n' "$domainName"
printf 'Nginx Proxy Manager mit dem Netzwerk %s verbinden. Proxyziel http://outline-mw:3010\n' "$proxyNetwork"
echo 'Image auf diesem Docker-Host bereitstellen, dann den Stack in Dockge starten.'
