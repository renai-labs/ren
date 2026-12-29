# @ren/brain-api

The calls between Ren and a brain, in both directions. Not public: not in `openapi.json` or the generated clients.

- `BrainApi`: a brain serves it, Ren calls it.
- `RenApi` and `SyncApi`: Ren serves them, a brain calls them.

## What belongs here

- `src/brain-api.ts`: the `BrainApi` and its one group, `brain`.
- `src/ren-api.ts`: the `RenApi`, which a brain calls with its brain token: `pull` for settings and apps, `models.refresh` for its model keys, `hands.access` for a session's hand, `hands.renew` at the end of a turn, `token.refresh`, and the artifacts. `CallingBrain` is the brain that the token names.
- `src/sync-api.ts`: the `SyncApi`, which saves chats to Ren and gives them back.
- `src/brain-token.ts`: `BrainToken`, the tokens of these calls, with their lifetimes, `sign` and `verify`: the Ren token (Ren to a brain), the brain token (a brain to Ren) and the client token (a client to the Chat API).
- `src/brain-mcp.ts`: `BrainMcp`, the paths and headers of Ren's MCP servers for a brain.
- `src/errors.ts`: the errors of these calls, with HTTP statuses.

## What does not

- Request and answer shapes that others use too (`Session.StartInput`, `Session.Started`, …). They live in `@ren/schema`.
- Ren's public endpoints (`@ren/protocol`).
- The Hand API, its client and the hand token (`@ren/hand-api`).

## Notes

- Brain API paths sit under `/ren/`, because the harness's own API shares the origin and owns `/api/*` (OpenCode).
- Both sides build on the same value: the brain with `HttpApiBuilder` and core with `HttpApiClient`. A change here changes both.
- The Ren server and a brain deploy separately, so a change must work with the previous version on the other side. So the values on the wire keep older names than the code: the paths under `/host/`, the token scopes `host` and `server`, the header `ren-host-token`, the field `hostToken` and the tags of the hand errors.

## Dependencies

`@ren/schema`, `effect`.

## Commands

```sh
bun typecheck
```
