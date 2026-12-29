# Contributing to Ren

The changes most likely to be accepted are:

- Bug fixes
- Fixes for self-hosting on other machines and clouds
- Performance improvements
- Missing standard behavior
- Documentation improvements

New features and changes to the app's design need a design review before you build them. If you are unsure whether a change fits, open an issue or ask on [Discord](https://discord.gg/JwUnbrvNmR).

Want to take on an issue? Leave a comment, and a maintainer will assign it unless someone is already working on it.

## Adding Models

A self-hosted Ren gets its models from LiteLLM. To add one, add it to [`self-host/litellm.yaml`](./self-host/litellm.yaml); this needs no change to Ren's code.

## Development

Ren requires the Bun version in the `packageManager` field of [`package.json`](./package.json), and Docker. From the repository root:

```bash
bun install
cp .env.example .env
docker compose up -d
bun run dev
```

`bun run dev` starts the API at `http://localhost:4000`. Run the other interfaces in separate terminals:

```bash
bun run dev:app    # the web app at http://localhost:5173
bun run dev:site   # the website and the docs
```

To run Ren the way a self-hoster does, use `./install.sh --build` in [`self-host`](./self-host).

### Packages

- `packages/schema`: shared types and contracts
- `packages/core`: domain behavior and persistence
- `packages/db`: the database schema and migrations
- `packages/protocol`: the public API definitions
- `packages/server`: the HTTP server
- `packages/client`: generated TypeScript clients
- `packages/brain`: the brain, which runs a chat's agent
- `packages/executor`: runs the agent's tools on its machine
- `packages/app`: the web app
- `packages/mobile`: the iOS and Android app
- `packages/cli`: the `ren` CLI
- `packages/site`: the website and the docs
- `repos/iron-proxy`: the egress proxy, in Go

### Verification

Run typechecks and tests from the affected package:

```bash
cd packages/core
bun run test
bun typecheck
```

`bun run check` and `bun run test` from the repository root cover everything that changed since `main`. Database tests need Postgres from `docker compose up -d`.

Follow the [style guide](./AGENTS.md) and the `AGENTS.md` files next to the code you change. After changing the API in `packages/protocol`, run `bun run generate`; never edit generated files directly.

## Pull Requests

### Link Issues

Bug fixes should reference an existing issue. Use `Fixes #123` or `Closes #123` in the PR description.

Before building new functionality, open a feature request that describes the problem, why it belongs in Ren, and your approach if you have one.

Base branches on `main`, update them with `git rebase origin/main`, and complete the [pull request template](./.github/pull_request_template.md).

### Keep It Focused

- Keep PRs small and focused.
- Explain the problem and why the change fixes it.
- Check whether the functionality already exists.
- For UI changes, include before-and-after screenshots or video.
- For logic changes, explain what you tested and how a reviewer can verify it.

### Keep It Brief

Write a short explanation in your own words. If the change cannot be explained briefly, the PR may be too large.

### Use Conventional Titles

Use `type(scope): summary`. Supported types are `feat`, `fix`, `docs`, `chore`, `refactor`, and `test`. The scope is optional.

Examples:

- `docs: update contributing guide`
- `fix(app): keep the draft when a chat reloads`
- `feat(cli): add a command to list spaces`

### Checks

Ren has no CI. The pre-push hook runs lint and typecheck, stops the push if either fails, and posts the results as `signoff/*` statuses on your commit with the [GitHub CLI](https://cli.github.com).

## Issues

Bug reports and feature requests use their issue templates. Ask support and how-to questions on [Discord](https://discord.gg/JwUnbrvNmR).
