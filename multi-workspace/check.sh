#!/usr/bin/env bash
# Run a read-only check, or explicitly initialize a fresh demo with --init.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
unset MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD
if [[ $# -gt 1 || ( $# -eq 1 && "$1" != "--init" ) ]]; then
  echo 'Zulässig ist nur der optionale Parameter --init.' >&2
  exit 2
fi
docker compose --project-name outline-mw-test --env-file .env --file compose.yaml \
  exec -T outline node --input-type=module - "$@" < smoke.mjs
