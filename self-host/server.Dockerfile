# Ren's server image with the Docker CLI, which starts brain containers through the host's Docker.
ARG SERVER_IMAGE
FROM docker:29-cli AS docker
FROM ${SERVER_IMAGE}
COPY --from=docker /usr/local/bin/docker /usr/local/bin/docker
