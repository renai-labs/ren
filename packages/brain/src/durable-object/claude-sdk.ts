// oxlint-disable-next-line ren/no-comments -- OpenCode replaces the SDK with a stub that throws in a worker, because a worker cannot start `claude`. Here `claude` runs in the brain's container, so wrangler.jsonc puts the SDK back.
export * from "@anthropic-ai/claude-agent-sdk"
