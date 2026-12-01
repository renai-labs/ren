# The web front of a self-hosted Ren: the app at /app/ and the API on every other path, on one origin,
# so the app needs no API URL at build. setup.sh builds the app first (packages/app/dist): the build
# needs more memory than Docker often has.
FROM caddy:2
COPY --from=app . /srv/app
COPY Caddyfile /etc/caddy/Caddyfile
