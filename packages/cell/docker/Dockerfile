FROM node:24-bookworm-slim AS esbuild
# The secret ca-bundle is SSL_CERT_FILE of the machine that builds, passed by test/lib/celld.ts. In a Ren sandbox it holds the egress CA, which
# reads TLS; elsewhere it is empty and npm uses its own CAs.
RUN --mount=type=secret,id=ca-bundle \
  if [ -s /run/secrets/ca-bundle ]; then export NODE_EXTRA_CA_CERTS=/run/secrets/ca-bundle; fi \
  && npm install --prefix /opt/esbuild esbuild@0.28.2 \
  && cp /opt/esbuild/node_modules/@esbuild/linux-*/bin/esbuild /usr/local/bin/esbuild

FROM ghcr.io/denoland/celld:0.6.2
COPY --from=esbuild /usr/local/bin/esbuild /usr/local/bin/esbuild
