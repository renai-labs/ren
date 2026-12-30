# @ren/executor

The executor: a small server on a hand. A brain calls it to run processes and change files, so a session's tools run on the hand and not in the brain. It serves the `HandApi` from `@ren/hand-api/hand-api`, an Effect RPC group, at `POST /v1/rpc` (NDJSON).

## What belongs here

- `src/executor.ts`: `Executor`, everything that a hand can do for a brain: `Interface`, `Service` and `layer`.
- `src/processes.ts`: `Processes`, the processes of the hand, with Effect's `ChildProcessSpawner`. Each process belongs to the brain that started it and runs in a scope of its own. A running process that its brain has not named for 30 seconds (a heartbeat, a read, a write or a kill) is killed with its group, even while a reader's connection still looks open: a frozen brain can hold a connection open for minutes. A client sends `process.heartbeat` at least every 5 seconds.
- `src/brains.ts`: `Brains`, the brains that this hand must refuse. Ren calls `executor.refuseBrain` for a brain that it retired: the executor stops the calls and the commands of that brain, and refuses its tokens up to that time. It also refuses a token with a lower brain generation than it has seen. `~/.ren/brains.json` keeps this over a restart, for the 16 minutes in which such a token can still be valid. When that file is damaged, the executor refuses each token from before its start, and every brain gets a new one from Ren.
- `src/files.ts`: `Files`, the file operations, with `node:fs`.
- `src/archive.ts`, `src/drives.ts`, `src/setup.ts`: `Archive` packs and unpacks folders, `Drives` mounts a space's drive, and `Setup` runs what the apps of a space install.
- `src/update.ts`: `Update`. Ren calls `executor.update` with the parts to download and the steps that the template added. `start.js` runs each step once, unpacks the parts and makes them current; then this executor answers, ends, and `start.js` starts the new one. If the new one fails 3 starts, `start.js` starts the old one again, and `hello` says so. Only a machine with a start script has the ability `update`.
- `src/drive/`: the drive of a space on a person's own device, as a normal folder that saves itself. `folder.ts` (`DriveFolder`) is one folder: it compares the files with the drive's list, wants uploads and downloads, and keeps both versions when two people changed a file. `drives.ts` (`DeviceDrives`) has all folders of the device, watches them and takes a copy away. `disk.ts` and `transfer.ts` read, move and send single files. `operations.ts` serves the calls of `@ren/hand-api/drive-api`. A delete on the device never reaches the drive, and no path leaves the folder. `DriveDisk.isKeptOut` names the files that never go in either direction, because Git, a shell, an editor or an agent runs commands from them when somebody opens the folder.
- `src/output-log.ts`: `OutputLog`, the output of one process: the kept chunks, the readers and their cursors, and the exit.
- `src/server.ts`: the RPC server. A gate on the route checks the hand token before the RPC server reads the body, and the `Authentication` middleware gives the caller's brain to the handlers.
- `src/device/`: the executor of a computer that a person connected. `DeviceExecutor.run` asks Ren for a connection, opens one WebSocket to the relay (`packages/relay`) and serves the Hand API over it; it opens no port. It connects again by itself, after 1 second and then after longer random waits up to 30 seconds, asks Ren once an hour whether its line belongs to another relay now, and stops when a newer connection of the same device is open, when the device was removed, or when it is too old for Ren. `DeviceServer` checks each hand token again with the keys of the last connection; its RPC server has no spans, because an error can name the command. It also serves the calls of `src/drive/`, and removes the drive copy of each space that Ren does not name at a connect.
- `Dockerfile`: the image Ren's Docker machine provider runs: the bundled `main.ts` on port 4100 (`HandApi.port`), with `ripgrep`, as the `bun` user in a `/workspace` that user owns. `@ren/executor/testing` builds it (`Image.build`).
- `src/main.ts`: the program. It provides `Executor.layer` and the platform services (`BunServices.layer`), which include the `ChildProcessSpawner`.

## Notes

- Ren signs hand tokens; the executor only verifies them with `HAND_PUBLIC_KEYS`. It holds no secrets.
- `Executor.layer` needs a `ChildProcessSpawner`; the composition root (`main.ts`, the tests) provides it. File operations stay on `node:fs` for `lstat` and typed `readdir`.
- `hello` lists the machine's shells (`shells`, by absolute path, its default first).
- A process's output is a log, like OpenCode's terminals (`pty.ts`):
  - Each `stdout` and `stderr` event carries its `offset`, the byte position at which it starts. stdout and stderr share one count.
  - `process.output` takes a `cursor` and replays the log from there, so a reader that lost its connection asks again from the last byte it got. Every reader reads on its own.
  - `process.output` also takes a `window` (`maxBytes`, `intervalMs`). Such a reader gets new output at most every `intervalMs`, only its last `maxBytes`, and a `skip` event with the length and newlines of what it left out. It never holds back the process.
  - `process.spawn` takes an `outputFile`: the executor also writes stdout and stderr to it, in arrival order, and makes its folder. A spawn whose file cannot be made fails and starts nothing.
  - The executor keeps the last 2 MiB. While a reader is behind, the process waits for it, for at most 15 seconds (three missed pings). Then the executor stops waiting for that reader, the oldest output is dropped, and a reader that asks for it gets the first byte that is still kept, at a higher offset than its cursor.
  - An exited process keeps its log and its exit for 45 seconds after its last read (or its exit, if nobody reads it), longer than a brain's 30-second reconnect window. Across all brains the executor keeps at most 64 MiB of exited output and forgets the oldest first.
- `process.write` refuses stdin at once with `StdinFullError` while the process's 16-write queue is full; the brain retries. `files.read` without a range and `files.write` refuse more than 8 MiB with `FileTooLargeError`: Effect RPC frames a message in 16 MiB, and bytes travel as base64.
- A process gets the executor's own environment variables with the request's `env` on top. OpenCode sends a workspace session no base environment.
- File operations follow OpenCode's local environment: `read` and `list` follow a final symlink, `stat` does not. Errors name the path the caller gave.
- File paths are not confined to `EXECUTOR_WORKSPACE`: an absolute path, or one with `..`, reaches anywhere the executor's user can. A process can already do so, so the workspace is where relative paths start, not a boundary.
- The executor reads `HAND_PUBLIC_KEYS` once, at start. Restart it after Ren adds a signing key, or tokens signed with that key are refused.
- The machine needs `rg` on its `PATH`: OpenCode's grep and glob run it through the executor.

## Configuration

| Variable                      | Meaning                                                               |
| ----------------------------- | --------------------------------------------------------------------- |
| `EXECUTOR_MACHINE_ID`         | The machine this executor is on. Tokens must name it.                 |
| `EXECUTOR_MACHINE_GENERATION` | The generation of the machine. If it is set, tokens must have it too. |
| `EXECUTOR_WORKSPACE`          | The directory relative paths resolve against. Default: cwd.           |
| `HAND_PUBLIC_KEYS`            | Ren's public keys.                                                    |
| `PORT`                        | Default 4100.                                                         |

A machine from before these names has `EXECUTOR_ENVIRONMENT_ID`, `EXECUTOR_ENVIRONMENT_GENERATION` and `ENVIRONMENT_PUBLIC_KEYS`. The executor reads each of them when the new name is not set.

## Dependencies

`@ren/schema`, `@ren/hand-api`, `effect`, `@effect/platform-bun`.

## Commands

```sh
bun run start
bun run test
bun typecheck
```

## The program for a person's computer

`src/device/main.ts` is the executor as one file, for macOS and Linux on arm64 and x64. `ren device connect` (`packages/cli/src/device`) downloads it, starts it and talks to it over Bun's IPC (`@ren/schema/device-process`). It opens no port and stops when `ren` is gone.

- **Build**: `script/device-program.ts <folder> <macos|linux> <arm64|x64>`. The version is a hash of the code, of Bun's version and of the kind of computer, so a deploy that changes none of them gives no computer a new download. The deploy builds each file on a runner of its kind, because a file for macOS must be signed on macOS.
- **Publish**: `packages/core/script/publish-device-programs.ts` uploads the files to `bundles/device/` and names them in `bundles/current.json`. A file never changes under its name.
- **Checksum**: a computer gets the version and the SHA-256 from Ren, and the file from the storage. `ren` checks the file after the download and before each start, and downloads it again if it is gone or changed. The checksum is in `current.json` of the same storage, so whoever can write there decides what computers run.
- **Update**: `ren` asks Ren at each connection and once an hour. If Ren goes back to the version that runs, the new one does not start. It downloads the new version, then the program ends when no command runs and no brain reads its output, or after 24 hours. A new version has to connect within a minute and stay online for a whole minute without a break. After three failed tries it gives way to the one before, which stays on the disk until then, and gets another chance an hour later. A crash never stops a download.
- **Files**: `~/.ren/bin/ren-device-<version>`, `~/.ren/device-program.json`, `~/.ren/device.json` (the device token, mode 0600) and `~/.ren/device.lock`. The folders have mode 0700.

### macOS

Gatekeeper checks a file that has the flag `com.apple.quarantine`. Browsers set it. `curl` and `ren` do not, so a Mac starts the program without a question.

The files are signed ad hoc, without a developer certificate. On a Mac whose administrator allows only known programs, they have no team ID that a rule could name, and the hash changes with each version. There the administrator has to allow the path `~/.ren/bin/`, if the management software can do that. Otherwise these Macs need files that are signed with a Developer ID.
