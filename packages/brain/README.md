# @ren/brain

The brain: it runs a chat's agent. It serves the Brain API to Ren and the Chat API to clients, calls the Ren API, and runs OpenCode as its harness. It runs as a normal program (on E2B, self-hosted Docker and a developer's machine) or as a Durable Object on Cloudflare.

## Folders

| Folder                  | Contents                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `src/process/`          | Starts a brain as a normal program: `main.ts`, with its SQLite storage, jobs, machine health and telemetry        |
| `src/durable-object/`   | Starts a brain on Cloudflare: the worker, the class `BrainObject`, and what OpenCode needs there                  |
| `src/harness/opencode/` | The code for OpenCode, behind the `Harness` interface of `src/harness/harness.ts`                                 |
| `src/hand/`             | How a brain reaches its hand through the Hand API                                                                 |
| `src/`                  | Shared code. It knows neither Cloudflare nor E2B                                                                  |
| `machine/`, `e2b/`      | `start.js`, which runs the brain and the executor on a machine, the bundles that machines download, and the image |

Lint keeps the borders: only `src/durable-object/` uses Cloudflare's types and imports, and only the OpenCode code uses `@opencode/*`.

## Shared code

- `brain.ts`: `Brain`, the runtime that both starts share: identity and variables (`Brain.Info`), activity, requests and the alarm.
- `brain-routes.ts`: `BrainRoutes`, the Brain API. `chat.ts`: `Chat`, the Chat API.
- `entry.ts`: checks the token and the size of each request. A client token reaches only `/chat/*`; every other path needs a Ren token.
- `harness-users.ts`: `HarnessUsers`, one open harness and the requests that use it. A request uses it until its response ends or the client disconnects. A close waits until nobody uses it, and an open waits for the close.
- `reconcile.ts`: what a chat needs after a restart: a queued message is sent again, an `Unfinished` turn continues, a question that nobody answers stops its turn.
- `current-token.ts`: `CurrentToken`, the brain token that the brain shows to Ren. It is renewed in its last hour.
- `ren-client.ts`: `RenClient`, how a brain asks Ren for a session's hand.
- `hot-reload.ts`: gets settings, models, apps, memory and keys from Ren with a pull.
- `sync.ts`, `restore.ts`: save chats to Ren and bring them back.
- `code-update.ts`: installs newer bundles and restarts. A Durable Object cannot, so Cloudflare gives it new code.

## Hands

- `hand/access.ts`: `HandAccess`, how a brain gets a session's `Hand.Access` (`{ directory, url, token, expiresAt, generation }`). `open` fails with `NotFound` (the session has no hand) or `Unavailable` (Ren does not answer, or cannot give a hand). `RenClient` is the production one; `@ren/brain/testing` has fixed and in-memory ones.
- `hand/connections.ts`: `HandConnections`, the executor connection of each session. Nothing connects before the first file or shell call. `release` drops the connection and renews the session's reservation on its hand, so the next call asks Ren again.
- `hand/session.ts`: `HandSession`, a session's processes and files on its hand, with no harness in them. `harness/opencode/workspace-driver.ts` turns it into OpenCode's tools.
- `hand/session/spawner.ts`: `HandSpawner`, a `ChildProcessSpawner` whose processes run on the hand.

Rules:

- A token is renewed in its last five minutes, or in its last third if it lives less than 15 minutes. Concurrent calls share one renewal. When the executor refuses a token that looks valid, the brain gets a new one once and tries again.
- When Ren does not answer, the old token is used while it is valid, and Ren is asked at most once in 30 seconds.
- When the hand does not answer, the connection closes, so the next call asks Ren again. The failed call is not sent again.
- The spawner follows a process's output from a cursor. It connects again every second when the stream drops or is silent for 15 seconds, and gives up when the executor no longer knows the process or was not heard from for 30 seconds.

## Alarm of a Durable Object

The next alarm is set before the wait for running turns, so a brain that dies during the wait opens again and continues. A wait lasts at most `WAIT_BUDGET_MS`, or the rest of the time that a question can stay open. The alarm first syncs, then reconciles. It closes the harness only when every chat is idle, no request uses the harness, and no request came meanwhile.

## Machines

A machine starts `start.js` from its image. It downloads the bundles of the brain, the executor and their dependencies, and runs both. The image can be older or newer than the bundles, so the file that starts a bundle keeps its path (`machine/entrypoints.ts`).

## Tests

```sh
bun run test
bun run test:cloudflare
bun typecheck
```

- `BRAIN_RUNTIME=wrangler` runs `brain.test.ts` against the worker in Wrangler instead of the program in Bun. `sync-storage*.test.ts` always use Wrangler, and `hand-lifecycle-object.slow.test.ts` runs only with that variable.
- `crash.slow.test.ts` kills a brain at the critical points of a turn.
- `opencode-import.test.ts` and `opencode-checkpoint.test.ts` read databases that older versions of OpenCode wrote (`bun run opencode:record`).
