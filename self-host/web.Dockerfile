# install.sh builds the app on the host: the build needs more memory than Docker often has.
FROM caddy:2
COPY --from=app . /srv/app
COPY Caddyfile /etc/caddy/Caddyfile
