# @ren/e2e

End-to-end tests across server, client, CLI and app (Playwright), and the chaos cases that need several real components at once (Bun).

## What belongs here

- Flows that cross package boundaries: API through the generated client, CLI against a live server, and app flows in a browser.
- Chaos cases that need a fault on a real link between components, a real platform (Docker, Wrangler, E2B, Cloudflare), a live model, or a seeded sequence of faults across components.

## What does not

- Unit and focused regression tests. Those live in each package's `test/` directory, beside the code they protect. The executor, brain and core suites own executor behaviour, hand connections, turns, alarms, crash recovery and model refresh, including the brain on real workerd.

## Dependencies

Any package, test-only. Chaos reuses `@ren/brain/testing` (`Wrangler`, `TestBrain`, `Shared`, `TestToken`) and `@ren/executor/testing` (`TestHand` keys), and runs the production brain worker with `REN_URL` set to the test issuer, which also answers the Ren API's `hands.access` and `token.refresh` for the hand each session was placed on. The issuer keeps no sessions: it answers the sync checkpoints and restore with no sessions, and refuses each upload. The real-stack cases run the real Ren server with Postgres instead, so sessions sync and restore there.

## Two runners

| Runner     | Files                   | Runtime | Command               |
| ---------- | ----------------------- | ------- | --------------------- |
| Playwright | `tests/**/*.spec.ts`    | Node    | `bun run test`        |
| Bun        | `chaos/cases/*.test.ts` | Bun     | `bun run chaos`, etc. |

Playwright's `testDir` is `./tests`, and `bunfig.toml` sets the Bun test root to `./chaos/cases`, so neither runner collects the other's files. Playwright specs run under Node: use `node:` APIs instead of `Bun.*` in `tests/`.

## Playwright stack

`script/serve.ts` creates an isolated database, migrates it and starts three processes, then drops the database on shutdown:

- The server on `E2E_PORT` (default 4010). API and CLI specs call it directly through `serverURL`.
- The app on `E2E_APP_PORT` (default 4011), served at the root and calling the server cross-origin with credentials. Playwright's `baseURL` is the app origin (`appOrigin` in `tests/lib/servers.ts`), so specs navigate to the app's paths.
- A mailbox on `E2E_MAILBOX_PORT` (default 4012). `GET /?to=<email>` returns the last email the server logged for that address, so specs read codes and links from real emails. `POST /script` with `{ reply?, tools? }` returns a marker; a chat message that contains it makes the stub model call those tools and give that reply (`script` in `tests/lib/servers.ts`).

## Chaos harness

```
chaos/
  cases/         plain bun:test files, named by behaviour
  lib/
    stack.ts     one local lane: control server, model provider, test issuer, Wrangler brain, executors
    process-stack.ts  the production server with a process brain and its own hand, each lane with its own ports and database
    faults/      the fault proxy that sits on every link, a slow, silent or cut TCP link, and the faults of a WebSocket
    clock/       a clock that a test moves, for one process
    postgres.ts  a Postgres container that stops, starts, freezes and loses its connections
    egress-lane.ts    the egress between a process brain and everything it calls
    case-list.ts      every fault of every part at every moment, and every pair of recoveries; an impossible one says why
    causes.ts    what causes each fault and how a case sees it, why a cause is missing, and the known bugs
    fault-run.ts      the moments, and one case: reach the moment, start the fault, see it, heal it, check
    final-check.ts    what must be true after every case
    machine-bundle.ts the programs of a machine from a built bundle
    adapters/    executor (local process, Docker), E2B, Cloudflare
    drivers/     Hand API client, Brain API and OpenCode session driver over TestBrain
    provider/    scripted model provider, test issuer, live model selection,
                 the chaos hand providers that read the lane's containers from a file,
                 and a Docker machine that pauses, resumes and gets lost
    server-main.ts  the Ren server with the chaos hand providers in place of Docker
    platform.ts  one skip reason per platform or credential, computed once
    preload.ts   refuses non-loopback requests outside the selected mode; tears down on SIGINT
  infra/         the E2B template (the executor image is packages/executor/Dockerfile)
script/chaos/    template.ts builds the E2B template
.runs/           ignored executor logs, one directory per run
```

`Stack.start` composes one local lane. Each link (core and user to brain, brain to hand, brain to core, brain to provider) goes through its own fault proxy, so a case can refuse a request before delivery, drop the reply after the upstream committed it, answer with a status, hold it, cut the reply after some bytes or lines, partition the link or cut every open connection. `cases/fault-proxy.test.ts` checks where each fault lands.

`ProcessStack.start` runs a process brain. The brain calls a `Link`, which forwards traffic through a fault proxy to Ren or the model. A case checks for a refused or held connection, a dead process, or a failed call before it releases the fault. A machine loss can require a person to open the chat. Those cases open it explicitly.

`FinalCheck` watches the database and the replies to the brain's uploads. It waits for a successful commit with a closed upload and a checkpoint that covers the turn. Only then does it open the chat, check the earlier commands and answers, and send a new message. It compares the saved messages with the live transcript and tries to start an upload and call the hand with each retired generation.

`cases/case-list.test.ts` prints the counts for single faults and ordered pairs of recoveries. `case-list.ts` keeps impossible cases with the reason. Each possible case without a way to cause it has its own `todo`. The runnable cases report elapsed time from the first fault through the final check. Run a single file through the memory queue, for example:

```sh
# In packages/e2e
CHAOS_FAULTS=. bun ../../script/memory.ts queue --mib=2048 -- bun test chaos/cases/faults.test.ts
CHAOS_CHAINS='then sync catches up' bun ../../script/memory.ts queue --mib=2048 -- bun test chaos/cases/chains.test.ts
```

`faults.test.ts` uses a private Postgres container. `egress-lane.test.ts` builds the egress locally and uses temporary certificates. Other process lanes use separate databases on loopback port 54320. Docker and a local Postgres are required to run all three files.

From the repository root, `bun run test:versions --commit=<revision>` compares the working tree with a local commit. The default is the last fetched `origin/main`; pass the last successful deploy explicitly if it differs. Both servers run on the current schema, so the baseline must include `machine_reads`. Only the default run counts for signoff, and its recorded SHA must still match `origin/main` at publication. The command rejects identical programs. It runs the applicable server, brain and executor combinations, then starts each version's source bundles with the other version's `start.js`. Each turn waits for a committed checkpoint and compares every saved message with the live transcript. These tests install native dependencies for the test computer. A start program from before the starter was a download gets only the three parts that it knows, as Ren sends them to such a machine. The first run builds both versions and caches them under `~/.cache/ren/versions`. Allow several GB of disk space.

The scripted model provider answers each call of a turn with the next step of its script: text, a tool call, a status with headers, a cut stream, a malformed frame or malformed tool arguments. `StubModel` from `@ren/brain/testing` gives one behaviour per script, and the provider and stream-fault cases need a different answer for each call of one turn.

A case that needs a platform or a credential uses `describe.skipIf` or `test.skipIf` with a reason from `lib/platform.ts`. The preload prints each unmet reason once.

## Commands

```sh
bun run test               # Playwright; needs `docker compose up -d`
bun run chaos              # the local lane: Wrangler, Docker; live and deployed cases skip
bun run test:versions      # from the root: old server, brain and hand with new ones; --commit=<the last deploy>
bun run chaos:live         # live-model cases; needs CHAOS_LIVE_MODEL
bun run chaos:deployed     # e2b and soak cases; needs E2B and Cloudflare credentials
bun run chaos:template     # bundle the executor and build the E2B template
bun typecheck
```

| Variable                                                                                                         | Use                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CHAOS_SEED`, `CHAOS_SEQUENCES`, `CHAOS_ACTIONS`                                                                 | The first seed of the seeded sequences (default 20261016), how many sequences run (3) and how many actions each has (20).                         |
| `CHAOS_FAULTS`, `CHAOS_CHAINS`                                                                                   | Patterns for the names of the single faults (default `command running$`; `.` runs all) and of the chains (default all).                           |
| `CHAOS_SLOW`                                                                                                     | Runs the cases that wait out OpenCode's retry schedule.                                                                                           |
| `CHAOS_SOAK_MS`                                                                                                  | How long the soak cycles run.                                                                                                                     |
| `CHAOS_LIVE_MODEL`, `CHAOS_LIVE_MODEL_ALT`                                                                       | One or two small models from the effective OpenCode config, such as `ren/anthropic/claude-haiku-5-5`.                                             |
| `CHAOS_LIVE_BASE_URL`                                                                                            | The inference host the test process may call in live mode.                                                                                        |
| `CHAOS_LIVE_CONFIG_DIR`                                                                                          | A folder whose `opencode.json` defines the live model's provider, such as a local inference service.                                              |
| `CHAOS_LIVE_API_KEY`                                                                                             | The live model's key, when the OpenCode config holds it as a literal that `opencode debug config` masks.                                          |
| `E2B_API_KEY`, `E2B_VCPU_SECOND_MICRO_USD`, `E2B_GIB_SECOND_MICRO_USD`, `CHAOS_E2B_TEMPLATE`, `CHAOS_E2B_DOMAIN` | Deployed machines.                                                                                                                                |
| `CHAOS_EGRESS_PUBLIC`, `CHAOS_EGRESS_PORT`                                                                       | A public TCP address (for example an ngrok TCP tunnel) that reaches the egress's tunnel port (default 4222); runs the E2B case behind the egress. |
| `CHAOS_CLOUDFLARE_URL`                                                                                           | The deployed Worker URL, with `{name}` for the per-run Worker name.                                                                               |
