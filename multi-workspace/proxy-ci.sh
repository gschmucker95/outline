#!/usr/bin/env bash
# Exercise the exact Dockge Compose file behind a temporary TLS reverse proxy.
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${RUNNER_ENVIRONMENT:-}" == github-hosted ]]
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/dockge"
# Only the reverse proxy joins this network. It reaches the published port
# at a private host address and has no access to the Compose network.
docker network create --driver bridge outline-external-proxy >/dev/null
bindIp="$(docker network inspect -f '{{(index .IPAM.Config 0).Gateway}}' outline-external-proxy)"
bash setup.sh wiki.example.test "$bindIp" 3010
imageName="$(docker compose config --images | grep '^ghcr.io/gschmucker95/outline-multi-workspace:')"
docker image tag "$1" "$imageName"
docker compose up --detach --wait --wait-timeout 300

certDir="$(mktemp -d)"
openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
  -subj '/CN=*.wiki.example.test' -addext 'subjectAltName=DNS:*.wiki.example.test' \
  -keyout "$certDir/key.pem" -out "$certDir/cert.pem" 2>/dev/null
cat > "$certDir/test.conf" <<'NGINX'
map $http_upgrade $connection_upgrade {
  default upgrade;
  '' close;
}
server {
  listen 443 ssl;
  http2 on;
  server_name *.wiki.example.test;
  ssl_certificate /tls/cert.pem;
  ssl_certificate_key /tls/key.pem;
  client_max_body_size 30m;
  access_log off;
  location / {
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_http_version 1.1;
    proxy_pass http://docker-host.test:3010;
  }
}
NGINX
docker run --name outline-mw-tls -d --network outline-external-proxy --add-host "docker-host.test:$bindIp" \
  -v "$certDir:/tls:ro" -v "$certDir/test.conf:/etc/nginx/conf.d/default.conf:ro" \
  -p 127.0.0.1:443:443 nginx:1.28-alpine >/dev/null
# Docker can accept TCP connections before the nginx worker has finished its
# first TLS setup. Retry the health check, keeping certificate checks enabled.
if ! curl --silent --show-error --fail --retry 12 --retry-all-errors --retry-delay 1 \
  --connect-timeout 4 --max-time 8 --noproxy '*' --cacert "$certDir/cert.pem" \
  --resolve app.wiki.example.test:443:127.0.0.1 https://app.wiki.example.test/_health -o /dev/null; then
  docker logs --tail 20 outline-mw-tls
  exit 1
fi
echo 'OK. HTTPS health check via published private host port.'
