# syntax=docker/dockerfile:1-labs
# Build from the repository root: docker build -f packages/server/Dockerfile .
FROM oven/bun:1.4.2 AS deps
WORKDIR /repo

COPY package.json bun.lock bunfig.toml tsconfig.base.json tsconfig.json ./
# Every workspace manifest: `--frozen-lockfile` checks the whole graph against bun.lock.
COPY --parents packages/*/package.json repos/iron-proxy/package.json ./
COPY patches ./patches
RUN bun install --frozen-lockfile --filter '@ren/server' --filter '@ren/db'

FROM oven/bun:1.4.2-slim AS runtime
WORKDIR /repo

# A self-hosted Ren starts brain containers through the host's Docker (SANDBOX_PROVIDER=docker).
ARG WITH_DOCKER_CLI=false
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates libstdc++6 \
 && if [ "$WITH_DOCKER_CLI" = "true" ]; then apt-get install -y --no-install-recommends docker-cli; fi \
 && rm -rf /var/lib/apt/lists/*

COPY --from=deps /repo ./
COPY packages/server ./packages/server
COPY packages/brain ./packages/brain
COPY packages/core ./packages/core
COPY packages/db ./packages/db
COPY packages/host-api ./packages/host-api
COPY packages/egress-api ./packages/egress-api
COPY packages/hand-api ./packages/hand-api
COPY packages/opencode-transcript ./packages/opencode-transcript
COPY packages/protocol ./packages/protocol
COPY packages/schema ./packages/schema
COPY packages/telemetry ./packages/telemetry
COPY packages/util ./packages/util
COPY packages/server/docker/start.sh /usr/local/bin/ren-server

WORKDIR /repo/packages/server
EXPOSE 4100 4443

ARG REN_VERSION=development
ENV REN_VERSION=$REN_VERSION

ENTRYPOINT ["/usr/local/bin/ren-server"]
