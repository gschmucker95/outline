#!/usr/bin/env bash
# Runs only on the disposable GitHub runner, after the local two-workspace test.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
umask 077
tempDir="$(mktemp -d)"
projectName="migration-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT}"
probeName="$projectName-probe"
imageId="$(docker compose images -q outline)"
docker image tag "$imageId" "$projectName:local"

# Never publish a port or reuse the local test database. Keep credentials
# stable across the upgrade and discard them with this temporary project.
for secretName in MW_SECRET_KEY MW_UTILS_SECRET MW_POSTGRES_PASSWORD; do
  secretValue="$(openssl rand -hex 32)"
  printf '%s=%s\n' "$secretName" "$secretValue" >> "$tempDir/.env"
done
cat > "$tempDir/override.yaml" <<'YAML'
services:
  outline:
    image: "${COMPOSE_PROJECT_NAME}:local"
    ports: !reset []
    environment:
      URL: "https://wiki.example.test"
      PROXY_HEADERS_TRUSTED: "true"
      ENABLE_MULTI_WORKSPACE: "${enableMulti:-false}"
      MIGRATE_EXISTING_WORKSPACE: "${migrateExisting:-false}"
      DEFAULT_WORKSPACE_SUBDOMAIN: "app"
      ENABLE_WORKSPACE_DELETION: "true"
      PROTECT_DEFAULT_WORKSPACE: "true"
  mailpit:
    ports: !reset []
YAML
testCompose=(docker compose --project-name "$projectName" --env-file "$tempDir/.env" -f compose.yaml -f "$tempDir/override.yaml")
cleanupTest() {
  docker rm -f "$probeName" >/dev/null 2>&1 || true
  "${testCompose[@]}" down --volumes >/dev/null
  rm -f -- "$tempDir/.env" "$tempDir/override.yaml"
  rmdir "$tempDir"
}
trap cleanupTest EXIT

# Check for the migration guard specifically. An unrelated startup failure,
# such as a bad connection to PostgreSQL, must never count as a refusal.
expectRefusal() {
  "$@" run --no-deps --detach --name "$probeName" \
    -e URL=https://wiki.example.test -e DEFAULT_WORKSPACE_SUBDOMAIN=app \
    -e ENABLE_MULTI_WORKSPACE=true -e MIGRATE_EXISTING_WORKSPACE=true outline >/dev/null
  for ((attempt=0; attempt<30; attempt++)); do
    if docker logs "$probeName" 2>&1 | grep -F 'Workspace migration refused' >/dev/null; then
      docker rm -f "$probeName" >/dev/null
      return 0
    fi
    sleep 1
  done
  echo 'Expected a controlled refusal of ambiguous migration data.' >&2
  return 1
}

runApiCheck() {
  "${testCompose[@]}" exec -T outline node --input-type=module - "$@" < migration.mjs
}

queryDatabase() {
  "${testCompose[@]}" exec -T postgres psql -U outline -d outline -XqAt -v ON_ERROR_STOP=1 -c "$1"
}

# The preceding ephemeral stack contains Alpha and Bravo and no migration marker.
expectRefusal docker compose
echo 'OK. Refused migration of multiple unmarked workspaces.'

export enableMulti=false migrateExisting=false
"${testCompose[@]}" up --no-build --detach --wait --wait-timeout 240
originalIds="$(runApiCheck seed)"
echo 'OK. Created a single workspace, administrator, collection and published document.'
"${testCompose[@]}" stop outline

# Simulate an existing custom domain on the isolated fixture, then verify
# that the refused attempt left the workspace untouched.
queryDatabase "UPDATE teams SET domain = 'other.example.test' WHERE name = 'Legacy'"
expectRefusal "${testCompose[@]}"
[[ "$(queryDatabase "SELECT subdomain FROM teams WHERE domain = 'other.example.test'")" == "legacy" ]]
queryDatabase "UPDATE teams SET domain = NULL WHERE name = 'Legacy'"
echo 'OK. Refused automatic changes to a custom domain.'

export enableMulti=true migrateExisting=true
"${testCompose[@]}" up --no-build --detach --wait --wait-timeout 180
runApiCheck migrate "$originalIds"
"${testCompose[@]}" restart outline
"${testCompose[@]}" up --no-build --detach --wait --wait-timeout 180
runApiCheck restart "$originalIds"
export migrateExisting=false
"${testCompose[@]}" up --no-build --detach --wait --wait-timeout 180
runApiCheck manage "$originalIds"
[[ "$(queryDatabase 'SELECT count(*) FROM teams WHERE "deletedAt" IS NULL')" == "2" ]]
[[ "$(queryDatabase "SELECT count(*) FROM teams WHERE subdomain = 'delta' AND \"deletedAt\" IS NOT NULL")" == "1" ]]
echo 'OK. Preserved original data after restart with migration enabled and disabled.'
