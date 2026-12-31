# @ren/brain

The brain: it runs a chat's agent. It serves the Brain API to Ren and the Chat API to clients, calls the Ren API, and runs OpenCode as its harness. It runs as a normal program (on E2B, self-hosted Docker and a developer's machine) or as a Durable Object on Cloudflare.

## Folders

| Folder                  | Contents                                                                                                   |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- |
| `src/process/`          | Starts a brain as a normal program: `main.ts`, with its SQLite storage, jobs, machine health and telemetry |
| `src/durable-object/`   | Starts a brain on Cloudflare: the worker, the class `BrainObject`, and what OpenCode needs there           |
| `cloudflare/`           | Builds and deploys the worker                                                                              |
| `cloudflare/`           | Builds and deploys the worker                                                                              |
| `src/harness/opencode/` | The code for OpenCode, behind the `Harness` interface of `src/harness/harness.ts`                          |
| `src/hand/`             | How a brain reaches its hand through the Hand API                                                          |
| `src/`                  | Shared code. It knows neither Cloudflare nor E2B                                                           |
| `machine/`, `e2b/`      | `start.sh` and `start.js`, which start a machine, the bundles that machines download, and the image        |

Lint keeps the borders: only `src/durable-object/` uses Cloudflare's types and imports, and only the OpenCode code uses `@opencode/*`.

## Shared code

- `brain.ts`: `Brain`, the runtime that both starts share: identity and variables (`Brain.Info`), activity and requests.
- `scheduler.ts`: `Scheduler`, the jobs that run again and again. `process/scheduler.ts` waits with timers, `durable-object/scheduler.ts` with the alarm.
- `jobs.ts`: `Jobs`, the jobs that every brain has: `save`, `reconcile`, `pull` and `notes`, and what triggers them.
- `brain-routes.ts`: `BrainRoutes`, the Brain API. `chat.ts`: `Chat`, the Chat API.
- `entry.ts`: checks the token and the size of each request. A client token reaches only `/chat/*`; every other path needs a Ren token.
- `harness-users.ts`: `HarnessUsers`, one open harness and the requests that use it. A request uses it until its response ends or the client disconnects. A close waits until nobody uses it, and an open waits for the close.
- `reconcile.ts`: `Reconcile`, the one check-up of all chats. It starts a queued message, continues a turn that was cut off, stops a question that nobody answers, then saves. An archived chat, and a brain that Ren closed, run nothing.
- `current-token.ts`: `CurrentToken`, the brain token that the brain shows to Ren. It is renewed in its last hour.
- `ren-client.ts`: `RenClient`, how a brain asks Ren for a session's hand. An older Ren answers the hand routes with a 404 that has no tagged error; only then does it use the old environment routes.
- `hot-reload.ts`: gets settings, models, apps, memory and keys from Ren with a pull.
- `sync.ts`, `restore.ts`: save chats to Ren and bring them back. A save sends the messages that changed (`@ren/opencode-transcript`), waits at most 30 seconds for each answer, and holds up neither the load of a chat nor a new message. During a turn, a chat is saved at most every five minutes, but a message of a person at once. Two sets of chats are on the brain's disk: `ren:restoring`, whose load has not ended, and `ren:not-whole`, of which this brain does not hold every message.
- `code-update.ts`: installs newer bundles and restarts. A Durable Object cannot, so Cloudflare gives it new code.

## Previews

- `previews.ts`: `Previews`, the running apps that a chat shows. The hand's executor knows the processes and what may reach them (`packages/executor/src/previews.ts`); the brain keeps the list, and gives each viewer a grant that ends.
- `preview-address.ts`: each app has an origin of its own, `<app>-<brain>`, so it shares no cookies, storage or scripts with Ren. `REN_PREVIEW_URL` names the domain, such as `https://*.example-previews.com`. Without it, only a brain on this computer shows previews, at `*.localhost`. The app is built with the same domain in `VITE_REN_PREVIEW_URL`, because its page allows frames of that domain only.
- `preview-door.ts`: answers on those origins. A code that works once becomes a cookie, and every request and WebSocket is checked with it.
- `preview-page.ts`: adds the script of `@ren/annotations` to the app's pages, only for a view inside Ren.

Where each kind of brain gets the domain:

| Brain            | Setup                                                                                                                                                           |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| On Cloudflare    | Add `REN_PREVIEW_URL` to the worker's variables, and a wildcard DNS record, certificate and route (`*.example-previews.com/*`) that lead to the worker          |
| Self-hosted      | Works at `*.localhost`. For a domain, see `REN_PREVIEW_URL` in the self-hosting guide                                                                           |
| On E2B           | Not supported: a sandbox has one address, and apps that share it could read each other's data. A chat whose brain is on Cloudflare can show apps of an E2B hand |
| On this computer | Nothing to set                                                                                                                                                  |

## Hands

- `hand/access.ts`: `HandAccess`, how a brain gets a session's `Hand.Access` (`{ directory, url, token, expiresAt, generation }`). `open` and `renew` fail with `HandError.Failed`, whose code says why and whether the agent can try again. `RenClient` is the production one; `@ren/brain/testing` has fixed and in-memory ones.
- `hand/connections.ts`: `HandConnections`, the executor connection of each session. Nothing connects before the first file or shell call. `release` drops the connection and renews the session's reservation on its hand, so the next call asks Ren again.
- `hand/drive-links.ts`: `DriveLinks`, asks Ren for one link for each file that a person's own device wants to send or fetch. `DriveCopy` in `packages/hand-api` does the copy with it, and `harness/opencode/device-drives.ts` is the part for the agent: instructions, permissions, notes and the tool that deletes a file.
- `hand/session.ts`: `HandSession`, a session's processes and files on its hand, with no harness in them. `harness/opencode/workspace-driver.ts` turns it into OpenCode's tools.
- `hand/session/spawner.ts`: `HandSpawner`, a `ChildProcessSpawner` whose processes run on the hand.

Rules:

- A token is renewed in its last five minutes, or in its last third if it lives less than 15 minutes. Concurrent calls share one renewal. When the executor refuses a token that looks valid, the brain gets a new one once and tries again.
- When Ren does not answer, or refuses an access that can be tried again, the old token is used while it is valid, and Ren is asked at most once in 30 seconds.
- When the hand does not answer, the connection closes, so the next call asks Ren again. The failed call is not sent again.
- The spawner follows a process's output from a cursor. It connects again every second when the stream drops or is silent for 15 seconds, and gives up when the executor no longer knows the process or was not heard from for 30 seconds.

## On Cloudflare

Each chat has its own Durable Object, named by the brain's id. Ren makes nothing there: Cloudflare starts the object at its first call.

- **Memory.** An object has 128 MB for its code and its data. `cloudflare/build.ts` makes a smaller worker than `wrangler dev`: minified, only ASCII (one character outside Latin-1 doubles the memory of the whole source), and without the packages that `alias` in `wrangler.jsonc` replaces with `absent.ts`. `test/worker-build.slow.test.ts` keeps the size and the start low.
- **Start.** Cloudflare refuses a worker whose modules need more than 1 second to load. So `worker.ts` and `brain-object.ts` import nothing big, and load `front-door.ts` and `object-brain.ts` with the first request. Keep it so.
- **Generation.** The object keeps the newest generation that Ren signed, in `ren:generation`. A Ren token of a newer one deletes all that the object stored and resets it, and the worker sends the request again. Tokens of an older one get 403. `POST /ren/erase` does the same without a request for the new brain. `generations.ts` gives the brain a storage handle that stops working at that moment, because OpenCode still writes for a short time after its end.
- **Deploy.** `bun run deploy:cloudflare --settings <file>`, where the file has the worker's variables as JSON. A turn that runs keeps its old code for up to 24 hours. `--immediate` stops running turns at once, for an urgent fix. Do not change a variable with `wrangler secret put`: it makes a deployment without the 24 hours, and turns stop after 5 minutes.

## Jobs and the alarm

Cloudflare removes a Durable Object from memory also while it works: only an alarm brings it back. So the alarm is set before the work, and comes every `ALARM_INTERVAL_MS` while a turn runs or a chat has unfinished work. A brain with no unfinished work and nothing to save has no alarm.

- A request schedules a check-up before it opens the harness. A read that reopens the harness also restarts periodic pulls.
- The object keeps each job’s next run in `ren:jobs`. It wakes at the earliest deadline, or within 30 seconds while a save is pending. A wake alone leaves the retry time intact. A new change can trigger a save sooner.
- A job never runs twice at one time. It ends after 5 minutes, and a job that hangs does not stop the others.
- The check-up closes the harness when every chat is idle and no request uses it. A process holds the harness open until retirement.
- Do not wait for a lock, or fork a child fiber, between a request and the opening of the harness. `storage.transaction` holds back each step that waits when it starts, and the object then stops for 30 seconds.

## A turn that was cut off

Ren writes a note for each chat that a lost machine cut off, and each pull carries the notes that no save has confirmed. The job `notes` opens these chats, and `Restore` adds the notes before anything else reaches the chat. A brain that is closing leaves them for the next process.

When the brain opens a harness with unfinished work, it first pulls settings from Ren. That confirms the generation and lets the brain drop deleted chats. If the pull fails, automatic recovery waits for another check-up. Before OpenCode resumes a turn, `harness/opencode/cut-off-turns.ts` checks it:

| The turn                                                                | What happens                                                                                  |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| was stopped by a person, also when the brain died before the stop ended | it ends. With the composer's Stop, the messages that waited to steer it then run              |
| was ended by Ren, such as at a shutdown                                 | it ends. The brain stores the claim time in `ren:stopped-turn:<chat>` before it ends the turn |
| is of an archived chat, or of a subagent of one                         | it ends                                                                                       |
| was continued 10 times already                                          | it ends with an error and a note, `SessionNote`                                               |
| waited for an answer                                                    | the question is asked again, and its answer continues the turn                                |
| ran a command or another call                                           | the call fails with the text that it may have run, and the turn continues                     |

### A person's Stop

A Stop wins over everything that wants to continue the chat after it: a note of Ren, a retry, a restore and the repair after a crash. `CutOffTurns` holds the rule for all of them.

- `stopping` stores the Stop in `ren:stop:<chat>` before OpenCode ends the turn: the claim of the turn, the last event of the chat, and whether the messages that waited to steer the turn run after it. Only the chat that the person stopped gets it, never its root.
- `continuing` wraps work that continues a turn. It starts none when the last event of the Stop is newer than every message of a person, or when a person wrote after the message that the turn answered. A note stays in the inbox then, and the agent reads it before the next message.
- `restoring` wraps a restore. A Stop that came before it, or while it ran, covers what the restore brings. Without a Stop, a first message that a cut-off restore left out runs once.
- `ending` is for Ren itself. It ends only the turn that runs, so a note can still continue the chat.

The next message of a person ends the Stop.

A Stop succeeds only when Ren has the end of the turn, so a new machine does not continue it when this one is lost right after. When the turn does not end, or Ren does not get its end, the Stop fails after a few seconds and says which. The Stop itself holds, and the brain keeps trying to save it.

Ren continues a chat when its sleeping device is back. A person can press Stop while the chat waits, when no turn runs. This Stop holds in the same way, and Ren's note then starts nothing until a person writes.

## Claude models on Cloudflare

A Claude subscription model needs the program `claude`, which a Durable Object cannot start. So each brain can start a container of its own (`harness/opencode/claude-container.ts`). It runs only `claude`; OpenCode stays in the object, and every tool runs on the hand of the chat.

- The container starts with the first step of such a model, and stops 30 seconds after its last process. OpenCode ends a process 5 minutes after the last turn that used it.
- It has no internet and no key. `claude` gets a placeholder and one address, `model.ren.internal`. The brain answers it, puts the key in and sends the request on (`durable-object/claude-requests.ts`).
- When the object starts again, it ends the processes that are left in the container and keeps the files of the history. A container of an older generation is destroyed. One that cannot be destroyed is never used.
- At most 8 processes run. The chat itself always has a place. A subagent waits for one, and takes that of a process that only waits for a tool.
- A container that does not start is tried 9 more times in about half an hour. The turn waits, and `session.live` tells the app why and until when. `session.retryClaude` and a change of the model end the wait: OpenCode then takes the step up again, with the model that the chat has by then. A deployment without the image fails the turn at once. If `claude` or its container ends during an answer, OpenCode takes the step up again.
- The image is `cloudflare/claude/Dockerfile`. After an update of the Claude Agent SDK, copy the version and the checksum from `bun.lock`; a test compares them. A deploy pushes the image before it uploads the worker, so a failed image changes nothing.

`BRAIN_RUNTIME=wrangler REN_SLOW=1 bun test test/claude-object.slow.test.ts` runs all of it in Wrangler, and needs Docker.

## Machines

The image has only Linux and tools. Everything that Ren writes, and every npm package, is a download, in five parts (`@ren/schema/bundle`):

| Part           | Contents                                             | A new version restarts  |
| -------------- | ---------------------------------------------------- | ----------------------- |
| `starter`      | `start.js` and the forwarder                         | the brain, the executor |
| `dependencies` | the npm packages that the brain and the executor use | the brain, the executor |
| `claude`       | the program of the Claude Agent SDK                  | the brain               |
| `brain`        | the source of the brain                              | the brain               |
| `executor`     | the source of the executor                           | the executor            |

- `start.sh`, in the image, downloads the starter and runs its `start.js`. That downloads the other parts and runs the brain and the executor. After an update to a newer starter, `start.js` ends and `start.sh` runs the new one.
- `start.js update` runs the steps that a template added, each one once (`~/.ren/steps.json`), then unpacks the parts. The brain and the executor of a hand both use it. When a new executor ends 3 times within a minute of its start, a hand goes back to the parts from before it.
- The versions change only when all parts are there and match their checksums, so a failed download leaves the old code running.
- The template's tag is a hash of the Dockerfiles, `start.sh`, the version of Bun and the size. A new tag replaces every machine at its next wake, so nothing that a machine downloads belongs in it. The image also has a copy of the big parts, only to save time.
- `dependencies` is an install of only the packages whose code a machine runs (`machine/bundle.ts`), so a package of the apps never reaches a machine.
- A starter can be older or newer than the bundles, so the file that starts a bundle keeps its path (`machine/entrypoints.ts`).
- `packages/core/script/publish-bundles.ts` uploads the parts and then names them in `current.json`.

## Tests

```sh
bun run test
bun run test:cloudflare
bun typecheck
```

- `BRAIN_RUNTIME=wrangler` runs `brain.test.ts` against the worker in Wrangler instead of the program in Bun. `sync-storage*.test.ts` always use Wrangler, and `hand-lifecycle-object.slow.test.ts` runs only with that variable.
- `crash.slow.test.ts` kills a brain at the critical points of a turn.
- `opencode-import.test.ts` and `opencode-checkpoint.test.ts` read databases that older versions of OpenCode wrote (`bun run opencode:record`).
