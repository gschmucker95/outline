# syntax=docker/dockerfile:1
# Outline 1.14.1 (Business Source License 1.1, see LICENSE).
# Combine the upstream Dockerfile.base and Dockerfile so a local build
# always uses the patched source instead of the published outline-base.
FROM node:26.15.1 AS builder
WORKDIR /opt/outline
RUN apt-get update && apt-get install -y --no-install-recommends cmake \
    && rm -rf /var/lib/apt/lists/* \
    && npm install -g corepack && corepack enable
ENV NODE_OPTIONS="--max-old-space-size=24000"
COPY package.json yarn.lock .yarnrc.yml ./
COPY patches/ ./patches/
RUN yarn install --immutable && yarn cache clean
COPY . .
RUN yarn build
RUN yarn workspaces focus --production && yarn cache clean

FROM node:26.15.1-slim AS runner
ARG VCS_REF
LABEL org.opencontainers.image.title="Outline Multi-Workspace (unofficial test build)" \
      org.opencontainers.image.source="https://github.com/gschmucker95/outline" \
      org.opencontainers.image.licenses="BUSL-1.1" \
      org.opencontainers.image.revision="${VCS_REF}"
WORKDIR /opt/outline
ENV NODE_ENV=production MALLOC_ARENA_MAX=2 PORT=3010 \
    FILE_STORAGE_LOCAL_ROOT_DIR=/var/lib/outline/data
RUN groupadd --gid 1001 nodejs && useradd --uid 1001 --gid nodejs --create-home --shell /usr/sbin/nologin nodejs \
    && mkdir -p /var/lib/outline/data && chown -R nodejs:nodejs /var/lib/outline /opt/outline
COPY --from=builder --chown=nodejs:nodejs /opt/outline/build ./build
COPY --from=builder --chown=nodejs:nodejs /opt/outline/server ./server
COPY --from=builder --chown=nodejs:nodejs /opt/outline/public ./public
COPY --from=builder --chown=nodejs:nodejs /opt/outline/node_modules ./node_modules
COPY --from=builder --chown=nodejs:nodejs /opt/outline/.sequelizerc /opt/outline/package.json /opt/outline/LICENSE ./
USER nodejs
EXPOSE 3010
CMD ["node", "build/server/index.js"]
