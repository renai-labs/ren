# @ren/relay

The relay: the meeting point between a brain and a device, such as a person's laptop. A device cannot be reached from the internet, so its executor (`packages/executor`, `src/device/`) opens one WebSocket to the relay and keeps it open. A brain sends its Hand API calls to the relay, and the relay carries each one over that line.

## What belongs here

- `src/relay.ts`: `Relay`, everything that both versions share: the token checks, the limits of each call, the refusals of brains, the check for an offline device, and the reports to Ren. It knows neither version.
- `src/calls.ts`: `Calls`, one open call: its credit in both directions, its cancel and its end.
- `src/lines.ts`: `Lines`, the open line of each device. Each version has its own layer.
- `src/records.ts`, `src/alarms.ts`: what the relay remembers of a device, and when it looks at the device again. Each version has its own layer.
- `src/presence.ts`: `Presence`, how the relay tells Ren that a device is online or offline.
- `src/routes.ts`: the HTTP routes of a call, `disconnect` and `refuse`, for both versions.
- `src/server.ts`: `RelayServer`, the version that a Bun server mounts at `/relay`. It keeps every line in memory, so it needs one copy of the server.
- `src/worker.ts`, `src/relay-object.ts`, `wrangler.jsonc`: the version for Cloudflare, with one Durable Object for each device.
- `cloudflare/`: builds and deploys that version. The `relay` job of the deploy workflow runs it; `infra/aws/README.md` has what an administrator sets.

## Notes

- The frames, the tokens and the paths are in `@ren/hand-api` (`relay-frames`, `device-token`, `relay-api`, `device-api`).
- The relay holds no secret of Ren. It checks tokens with Ren's public keys. It keeps the report token of the open line, with what the computer said about itself for Ren (its folder, versions and browsers), the ids of the connections that were used, and for 16 minutes the brains that it must refuse. It stores and logs no command, no output and no other token.
- A line can carry calls after Ren took its "online" report. Until then a call gets `deviceOffline`.
- There is no resume of a call. When the line drops, every open call ends. The process and its output stay on the device, and the brain asks for the output again from its last offset.
- Each call has its own credit of 256 KiB in each direction. A sender without credit waits, so a call that nobody reads holds back only itself.
- The Durable Object hibernates while its line is quiet. The runtime answers the pings, also after the worker was deleted. So a pong does not say that the relay works. An alarm looks at the time of the last ping every 60 to 90 seconds, and the relay then sends `alive`. A device that gets no frame but pongs for 5 minutes connects again. Its memory is empty after it wakes, so what must stay is in its storage.
- A device asks Ren once an hour where its line belongs, so Ren can change its relay. It moves when no command runs, or after 24 hours. Until then it works through the old relay, and Ren sends removals and refusals there.
- A device has the keys that Ren gave it with its connection. A token with an unknown key makes it connect again for the new ones, at most once a minute.
- To mount `RelayServer`: provide `Relay.Keys`, `Presence.Service`, `RelayServer.relay` and `RelayServer.withoutHttpSpans`, give the HTTP server `RelayServer.websocket`, and build `RelayServer.reconnectBeforeStop` after the HTTP server. The spans must be off, because a device sends its report token in a header.
- workerd holds back what a request sends after its caller went away, for up to 10 seconds. So a call that a brain cancels can end on the device that much later. Without credit it sends at most 256 KiB in that time.
- Cloudflare gives no warning before it resets an object, such as about 5 minutes after a deploy while calls are open. The device connects again at once. An open call of a brain gets no end then, only silence, so it ends at the brain's own time limit. A quiet line survives a deploy.

## Configuration of the worker

| Variable           | Meaning                                         |
| ------------------ | ----------------------------------------------- |
| `HAND_PUBLIC_KEYS` | Ren's public keys, as JSON.                     |
| `REN_URL`          | Where the relay reports a device's connections. |

`bun run deploy:cloudflare` reads `REN_URL` and `DEVICE_RELAY_URL` from its environment, asks Ren for the keys, and uses the login of Wrangler. It tags the worker with a hash of its code and settings, and does nothing when the live worker has that tag. When Cloudflare does not say what is live, it fails. A change of a variable by hand is undone at the next deploy.

## Dependencies

`@ren/schema`, `@ren/hand-api`, `effect`. The tests start a real executor.

## Commands

```sh
bun run test              # the suite against the version for a Bun server
REN_SLOW=1 bun run test   # also against the Durable Object, on Wrangler in local mode
bun typecheck
```
