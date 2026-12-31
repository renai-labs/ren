# Ren

This file has only the rules for all of Ren. Load the other instructions when your task needs them.

| Task                                    | Instructions                                                                 |
| --------------------------------------- | ---------------------------------------------------------------------------- |
| Change a package                        | `packages/<name>/AGENTS.md`. Read a file in the package to load it.          |
| Change the egress (Go)                  | `repos/iron-proxy/AGENTS.md`.                                                |
| Write Effect code                       | The `effect` skill.                                                          |
| Write React or interface code           | The `react` and `interface` skills.                                          |
| Run, debug or verify Ren                | The `ren-dev` skill.                                                         |
| Review code or prepare commits          | The `ren-dev` skill (scope, review checkpoints and test selection).          |
| Change a UI component or the theme      | `packages/ui/AGENTS.md` and the `shadcn` skill.                              |
| Change lint rules or `oxlint.config.ts` | `script/AGENTS.md`.                                                          |
| Change Turborepo config                 | `docs/` in the installed `turbo` package. Its behaviour differs from memory. |

## Vocabulary

- **Brain**: the agent loop that serves a session, or every session in a space. It serves the Brain API and the Chat API.
- **Harness**: the agent runtime inside a brain, such as OpenCode.
- **Hand**: the computer where a brain's tools run, served by an **executor**.
- **Machine**: one computer. It can be a brain, a hand or both. A **MachineProvider** makes machines; a **MachineTemplate** is the saved config for one.
- **Runtime**: a brain's harness, machine, hand and scope. A space has one, and each session keeps the one it started with.

## Git

- The default branch is `main`.
- Commits and PR titles use `type(scope): summary` with one of `feat`, `fix`, `docs`, `chore`, `refactor`, `test`. The scope is optional.
- Branch names are at most three hyphenated words, with no prefix such as `feat/`. A branch for a Ren task starts with the lowercase task ID: `renai-35-github-linkback`.
- `main` takes rebase merges only, and nobody pushes to it directly. The one exception is a git subtree pull (`repos/effect`, `repos/iron-proxy`): its merge commit must stay, because the next `git subtree pull` reads it. Make the pull on the latest `main` in a pull request that changes nothing else. After approval, an admin lands it with `bun script/subtree-land.ts <number>`, which moves `main` to the pull request's commit.

## Public repository

This repository is public. Code, comments, docs, tests, fixtures, commit messages, pull requests and issues are public. Never write these into any of them:

- Customer data: the names of customers and their people, their files, domains or usage, and any value read from production.
- The private services. Call them only "the inference service" and "the integrations service". Do not name their repositories, files, hosts, accounts, vendors, prices or counts, and do not describe how they work inside.
- How a model provider's subscription is used inside: sign-in methods, scopes, client IDs, headers, refusal codes.
- Earlier Ren products and other Ren repositories.
- Specs, design notes and runbooks. Keep them outside the repository; `/specs/` and `/docs/` are ignored.
- Links to internal tools: design files, Slack messages, dashboards.

## Layering

- Runtime dependencies point from `schema` to `protocol`, `db` and `core`, and from those to `server`.
- `brain` runs a chat's agent. It depends only on `schema`, `telemetry`, `brain-api`, `hand-api`, `opencode-transcript` and the Chat API (`@ren/protocol/chat`, which it serves to clients). Only `src/durable-object/` knows Cloudflare, `src/process/` starts a brain as a normal program, and only the OpenCode code knows OpenCode.
- `brain-api` is the internal contract between Ren and a brain, one API per direction: `BrainApi` (`brain` serves, `core` calls) and `RenApi` (`server` serves, `brain` calls). It depends only on `schema`.
- `hand-api` is the internal contract between a brain and a hand's executor, and the hand token Ren signs for it: it depends only on `schema`; `core` signs, `brain` calls and `executor` serves.
- `relay` carries the calls of a brain to a person's computer, which opens one line to it. It depends only on `schema`, `telemetry` and `hand-api`. `server` mounts it, and `src/worker.ts` is the same relay on Cloudflare.
- `executor` runs on a hand's machine and serves the Hand API. It depends only on `schema`, `telemetry` and `hand-api`.
- `opencode-transcript` holds what Ren knows about OpenCode's storage: it syncs OpenCode's tables to Ren (`OpenCodeSync`), reads its rows and translates them into the Chat API types. It depends only on `schema`, `@opencode/schema` and `@opencode/core/session/info`. `brain` and `server` use it; `core` never imports it.
- `client` may depend only on `schema` and `protocol`. `chat` builds on `client`, `schema` and `protocol` and is the live chat runtime for every client platform. `sdk` builds on `client`; `cli` builds on `sdk`; `app` builds on `client`, `chat`, `schema`, `ui` and `util`, and uses `better-auth/client` for auth flows.
- `mobile` is the iOS and Android app (Expo). It builds on `client`, `chat`, `schema` and `util`, never on `app` or `ui`: logic both apps need moves into the package that owns it.
- `util` is browser-safe and imports nothing from Ren: generic helpers with a second user go there, Ren concepts go in `schema`.
- `annotations` selects and marks elements in a web page: a script inside the page, a controller for the app that embeds it, and the data that finds an element again. It imports nothing from Ren.
- `telemetry` is how a process sends telemetry: OTLP export from the standard `OTEL_*` variables, and PostHog's error reporter in `posthog.ts`, the only module that knows a telemetry vendor. It imports nothing from Ren. `core`, `server`, `brain` and `executor` use it; only a process's main file provides `PostHog.layer`.
- `client`, `chat`, `sdk`, `cli`, `app`, `mobile` and `ui` never import `core`, `db`, `server`, `brain-api` or `hand-api`.
- `httpapi-codegen` stays independent of every Ren package.
- `repos/` holds read-only copies of external repositories. Prefer their patterns over memory or web search. Do not edit or import them. The one exception is `repos/iron-proxy`, Ren's egress: a subtree of iron-proxy (Go) that Ren builds on and edits, and a workspace (`@ren/egress`). See `repos/iron-proxy/AGENTS.md`.

## Style

Lint enforces most style rules. Run `bun run check` and follow each message. These rules need judgment:

- Keep logic in one function unless it is composable or reusable. Do not extract single-use helpers. Inline single-use variables.
- Validate unknown input once at the boundary; trust the resulting types afterwards.
- Avoid `try`/`catch` and unchecked casts.
- Prefer Bun APIs, such as `Bun.file()`, when they fit.
- Rely on type inference; add explicit annotations only for exports or when inference fails.
- Prefer functional array methods (`flatMap`, `filter`, `map`) over `for` loops. Use type guards on `filter` to keep inference downstream.
- Avoid destructuring; use dot access.
- Pass a boolean that sits next to other parameters in an options object (`grantAccess(subject, { isRetry: true })`), never as a bare `true` or `false`.
- Optional properties are `key?: T`. Write `key?: T | undefined` only when callers pass `undefined` on purpose.
- Each module starts with a self-namespace export (`export * as Health from "./health.js"`), then its imports. Package barrels (`src/index.ts`) re-export namespaces only.
- Import a module's namespace by name: `import { Health } from "@ren/core/health"`. Relative imports use `.js` extensions. Do not use type-position `import("...")`.
- Never edit generated files. After a change to `@ren/protocol`, the server's `HttpApi`, Better Auth or design tokens, run `bun run generate` from the repo root.

## Testing

- Write the test first. Make sure that it fails before the change and passes after it.
- Test the hot paths first. Do not test an edge case that no user or caller can cause.
- Test each behaviour one time, at the lowest level that can show it, in the package that owns it. Before you add a test, find the tests of that behaviour and add to them.
- Write a unit test only for a rule that is not clear from the code, a race or a bug. Do not test a simple fact, such as a constant, a config value or a library that operates as its documentation tells.
- Do not write placeholder tests, or tests that compare lists of keys, coverage matrices or specification text.
- Do not use mocks or real-time waits. Use real dependencies, and use `TestClock`, a latch or an event that the test can see.
- For a bug that has no fix, write a `test.todo` with the issue ID in its name. After the fix, run `bun test --todo` and change each `test.todo` that passes to `test`.
- Run `bun run test` from the package directory. It runs the test files that import a file changed since the branch left `main`; `bun run test:all` runs them all.
- A test that takes more than 5 seconds is slow. When you add or change a test, or any run shows a test that takes that long, move it to a `<name>.slow.test.ts` file beside the original and share its helpers through `test/lib`. `bun run test` prints only failures, so run `bun test <file>` to see each test's duration. `bun run test` skips `*.slow.test.ts` files unless `REN_SLOW=1` is set. A test that runs into its timeout is broken, not slow: fix it, do not move it.

## Checks

- Run `bun run check` from the repo root. It covers what changed since the branch left `main`; `bun run check:all` covers everything, and the pre-push hook reuses or runs it and attaches it and the latest test runs to the commit (`CONTRIBUTING.md`, Signoff). Run `bun run format` to fix formatting.
- The mobile checks are Turbo tasks of `@ren/mobile`: `check:bundle` (Metro export with Hermes bytecode; run it before a mobile release), `check:bundle:fast` (the same export without bytecode, in `bun run check` when the mobile package or a package it imports changed), `check:generated` (part of `lint:all`) and `check:doctor` (network, uncached, only in `bun run check` when the lockfile, the root or mobile `package.json` or the Expo config changed). Neither export is in `typecheck:all`: it takes about 2 minutes on a 2-CPU sandbox, and the pre-push hook runs `typecheck:all`. Add new heavy checks the same way, so they run under the memory queue of `lint` and `typecheck`.
- A package's `test:all` script and the root `lint` and `typecheck` scripts go through `script/signoff/record.ts`. Keep it there when you change one.
- Run `bun typecheck` from a package directory to typecheck one package. Never run `tsc` directly.
- Typecheck runs `tsrs -b` (a Rust port of TypeScript 7.1, the compiler behind Oxlint's type-aware rules) and uses project references. A package's `tsconfig.src.json` emits declarations to `node_modules/.ts-dist`, and a dependent reads those instead of the package's source. `tsconfig.tests.json` covers `test` and `script`; `tsconfig.json` lists both. When you add a dependency between packages, add the reference to both files.
