# Linux and the program of the Claude Agent SDK, for the container of a brain on Cloudflare. It holds no key and no code of Ren.
# The version and the checksum are those of bun.lock. test/claude-image.test.ts fails when they differ.
FROM debian:trixie-slim AS fetch
ADD https://registry.npmjs.org/@anthropic-ai/claude-agent-sdk-linux-x64/-/claude-agent-sdk-linux-x64-0.3.358.tgz /tmp/program.tgz
RUN echo "6d97c2c765136017824cdb7f80f4522be1a7947beacdbb6097425832cad63a1e5c57bd5da0ee0683f702e10cdfddcbfe2738fb1e38391f8206ff78ee31f9c65c  /tmp/program.tgz" | sha512sum -c - \
  && mkdir /out && tar -xzf /tmp/program.tgz -C /out --strip-components=1 && chmod 755 /out/claude

FROM debian:trixie-slim
COPY --from=fetch /out/claude /usr/local/bin/claude
RUN mkdir -p /work /state
WORKDIR /work
CMD ["sleep", "infinity"]
