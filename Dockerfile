ARG BUN_VERSION=1.4.2
FROM oven/bun:${BUN_VERSION} AS base

WORKDIR /app

FROM base AS install
ARG BUN_VERSION
ARG TARGETOS
ARG TARGETARCH
COPY package.json bun.lock bunfig.toml ./
COPY patches/ patches/
COPY apps/desktop/package.json apps/desktop/package.json
COPY apps/docs/package.json apps/docs/package.json
COPY apps/web/package.json apps/web/package.json
COPY apps/www/package.json apps/www/package.json
COPY packages/automation/package.json packages/automation/package.json
COPY packages/locale/package.json packages/locale/package.json
COPY packages/platform/package.json packages/platform/package.json
COPY packages/theme/package.json packages/theme/package.json
COPY servers/weblink-ws-server/package.json servers/weblink-ws-server/package.json
COPY servers/weblink-ws-worker/package.json servers/weblink-ws-worker/package.json
RUN --mount=type=cache,id=weblink-bun-${BUN_VERSION}-${TARGETOS}-${TARGETARCH},target=/bun-cache \
    BUN_INSTALL_CACHE_DIR=/bun-cache HUSKY=0 bun install --frozen-lockfile --prefer-offline --filter weblink-workspace --filter @weblink/web

FROM install AS build
COPY apps/web/ apps/web/
COPY packages/ packages/

ARG VITE_WEBSOCKET_URL
ARG WEBLINK_STUN_SERVERS
ARG VITE_TURN_SERVERS

RUN bun run build

FROM nginx:alpine
COPY --from=build /app/apps/web/dist /usr/share/nginx/html

COPY docker/nginx.conf.template /etc/nginx/nginx.conf.template
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

EXPOSE 80 443

ENTRYPOINT ["entrypoint.sh"]
