# install.sh builds the app on the host: the build needs more memory than Docker often has.
FROM caddy:2
COPY --from=app . /srv/app
COPY Caddyfile /etc/caddy/Caddyfile
# The app's page allows frames of the previews domain only, which is known when the container starts.
CMD ["sh", "-c", "sed -i \"s#http://[*].localhost:[*][^\\\"]*#http://*.localhost:* $REN_PREVIEW_URL#\" /srv/app/index.html && exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]
