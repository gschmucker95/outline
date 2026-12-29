#!/usr/bin/env bash
# Prepare a new Dockge stack. No secrets are passed on the command line.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
domainName="${1:-}"
bindIp="${2:-}"
bindPort="${3:-3010}"
if [[ -z "$domainName" || -z "$bindIp" || $# -gt 3 ]]; then
  printf '%s\n' 'Aufruf  bash setup.sh wiki.example.org 192.168.10.20 [3010]' >&2
  exit 2
fi
domainName="${domainName,,}"
labelPattern='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
if [[ ! "$domainName" =~ ^($labelPattern\.)+[a-z]{2,63}$ || ${#domainName} -gt 189 ]]; then
  echo 'Basisdomain als DNS-Namen ohne https, Pfad, Port, Platzhalter oder abschließenden Punkt angeben.' >&2
  exit 2
fi
isPrivateIpv4() {
  local octet
  local -a octets
  [[ "$1" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || return 1
  IFS=. read -r -a octets <<< "$1"
  for octet in "${octets[@]}"; do
    [[ "$octet" =~ ^(0|[1-9][0-9]{0,2})$ ]] && (( octet <= 255 )) || return 1
  done
  (( octets[0] == 10 ||
     (octets[0] == 172 && octets[1] >= 16 && octets[1] <= 31) ||
     (octets[0] == 192 && octets[1] == 168) ))
}
if ! isPrivateIpv4 "$bindIp"; then
  echo 'Private IPv4-Adresse des Docker-Hosts angeben (10.x, 172.16 bis 172.31 oder 192.168.x).' >&2
  exit 2
fi
if [[ ! "$bindPort" =~ ^[1-9][0-9]{3,4}$ ]] || (( bindPort < 1024 || bindPort > 65535 )); then
  echo 'Einen freien TCP-Port zwischen 1024 und 65535 angeben.' >&2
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
  printf 'MW_DOMAIN=%s\nMW_BIND_IP=%s\nMW_BIND_PORT=%s\nMW_MAILPIT_PORT=18025\n' "$domainName" "$bindIp" "$bindPort"
  printf '%s\n' 'ENABLE_MULTI_WORKSPACE=true' 'MIGRATE_EXISTING_WORKSPACE=false' 'DEFAULT_WORKSPACE_SUBDOMAIN='
  printf '%s\n' 'ENABLE_WORKSPACE_DELETION=false' 'PROTECT_DEFAULT_WORKSPACE=true'
  for secretName in MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD; do
    secretValue="$(openssl rand -hex 32)"
    printf '%s=%s\n' "$secretName" "$secretValue"
  done
  printf '%s\n' 'MW_SMTP_HOST=mailpit' 'MW_SMTP_PORT=1025' 'MW_SMTP_FROM_EMAIL=outline@example.com' \
    'MW_SMTP_SECURE=false' 'MW_SMTP_DISABLE_STARTTLS=true' 'MW_SMTP_USERNAME=' 'MW_SMTP_PASSWORD='
} > "$tmpFile"
docker compose --env-file "$tmpFile" -f compose.yaml config --quiet
ln "$tmpFile" .env
printf 'Stack vorbereitet. Startseite https://app.%s\n' "$domainName"
printf 'NPM-Ziel http://%s:%s. Den Zugriff per Firewall auf den NPM-Host begrenzen.\n' "$bindIp" "$bindPort"
echo 'Image auf diesem Docker-Host bereitstellen, dann den Stack in Dockge starten.'
