# @ren/hand-api

The Hand API: the internal contract between a brain and the executor on its hand (a sandbox, a container). A brain (`packages/brain`) calls it; an executor (`packages/executor`) serves it; Ren (`packages/core`) signs the token that lets one brain use the executor of one hand.

## What belongs here

- `src/hand-api.ts`: `HandApi`. `HandApi.Rpcs` is the Effect `RpcGroup` that an executor serves at `POST /v1/rpc` and a brain calls with a hand token. Its shapes, its errors, the `Authentication` middleware and the `Caller` live beside it.
- `src/hand-client.ts`: `HandClient`, the typed client of `HandApi.Rpcs` (`make`, `Client`) and the RPC `path`.
- `src/hand-token.ts`: the token that lets one brain use the executor of one hand. Ren signs `HandToken.Claims` with `typ` `hand` and a `machine` id. While a machine has an `old_id`, Ren signs `HandToken.OldClaims` with `typ` `environment` and that `env_` id. An executor accepts both forms. Ren signs with `ENVIRONMENT_KEYS`, and an executor has only the public keys, so a brain that can read its own files still cannot sign. `HandToken.RefuseClaims` is the token of Ren itself for `executor.refuseBrain`, and is good for nothing else.
- `src/executor-variables.ts`: the variables that Ren gives an executor. Ren sets each one under its new and its old name, and an executor reads the new one first.
- `src/hidden-variables.ts`: the list of variables that an executor keeps from the commands it runs. The starter uses it, so it imports nothing.
- `src/machine-update.ts`: the input of `executor.update`. The starter reads it, so it is apart from the rest of the Hand API.
- `src/forwarder.ts`: the files that the brain and the executor share with the egress forwarder of their machine.
- `src/signal.ts`: the signal names a process can get or exit by.

## Notes

- The Hand API is RPC, not `HttpApi`: it is not in OpenAPI and has no HTTP statuses. Its one path is `/v1/rpc`. An executor checks the hand token on the HTTP request before the RPC server decodes a payload; every RPC declares `UnauthorizedError` through the `Authentication` middleware. `HandClient.make` maps an HTTP 401 to that typed error after one retry with the token read again. Each unary call has a time limit (`answerWithin`); a call that ends without an answer calls `onNoAnswer`.
- Both sides build on the same value: the executor with `RpcServer` and a brain with `HandClient.make`. A change here changes both.
- A brain and an executor deploy separately, so a change must work with the previous version on the other side.

## Dependencies

`@ren/schema`, `effect`.

## Commands

```sh
bun run test
bun typecheck
```
