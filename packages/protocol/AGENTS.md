# @ren/protocol

- One `HttpApiGroup` per domain in `src/groups/<domain>.ts`, named `<domain>`, then added to `src/api.ts`. The group name is also the client group name.
- Endpoint names are `<domain>.<action>` (`pod.list`, `pod.get`), and match the OpenAPI `identifier` annotation.
- Paths start with `/`.
- Reuse schemas from `@ren/schema` for request and response bodies. Define request-only shapes here.
- Declare every error an endpoint can return. Shared errors live in `src/errors.ts` with an `httpApiStatus`.
- Wrap a hand-written endpoint in `Primitive.described(endpoint, summary, description)`. It sets the OpenAPI `identifier` to the endpoint's name.
- After any change, run `bun run generate` from the repo root and commit the regenerated clients.
- Primitive groups use `Primitive.group(definition, exposure, [Primitive.list(definition), …])`, one constructor per declared operation and `Primitive.action(definition, name)` per action. Pass `{ invalid: true }` when the action can fail validation, to declare `InvalidRequestError`. The constructors add routes, errors, annotations and middleware.
- Hand-written groups are exceptions listed with a reason in `script/contract.ts`. Better Auth owns `/auth/*`, which is outside this API.
- Every group carries an `Exposure` annotation.
- Each endpoint of an `sdk` group is also a Ren MCP tool. To keep one out, annotate it with `Mcp.Hidden` and the reason.
- `bun run generate` fails when `script/contract.ts` finds a group that is neither a primitive nor a listed exception, or a primitive group that does not serve exactly its declared operations.
