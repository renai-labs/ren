export * as DurableObjectOpenCode from "./open-code.js"

import { Workspace } from "@opencode/core/workspace"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { ServerWorkerd } from "@opencode/server/workerd"
import { Effect, Layer, Option } from "effect"
import { HttpServer } from "effect/http"
import manifest from "../../package.json"
import { EgressFetch } from "../egress-fetch.js"
import { ClaudeContainer } from "../harness/opencode/claude-container.js"
import { OpenCodeHarness } from "../harness/opencode/harness.js"
import { OpenCodeServer } from "../harness/opencode/server.js"
import { RenWorkspaceDriver } from "../harness/opencode/workspace-driver.js"

// oxlint-disable-next-line ren/no-comments -- OpenCode calls the global `fetch` for the code of the execute tool. Every object of the isolate shares that one, so it cannot have the login of one brain.
const keysNote =
  "In the code of the `execute` tool, `fetch` cannot use a key that starts with `ren:`. Use the tools of the app there."

// oxlint-disable-next-line ren/no-comments -- An idle object closes its harness, which ends the commands that still run. The person sees the start of a command only, so the agent must tell them.
const backgroundNote =
  "A command in the background ends soon after your reply, also when it is not finished, and you get no result. Wait for its result before you reply. When the person asks for something that must run on after the reply, such as a server, tell them first that it stops then."

const layerWith = (
  storage: DurableObjectStorage,
  fetch: EgressFetch.Fetch,
  claude: Option.Option<ClaudeContainer.Interface>,
) =>
  OpenCodeHarness.layerWith((endpoints, refreshKey, connections, config, settings, apps, channels, ren, options) => {
    const serverOptions = {
      storage,
      fetch,
      app: { name: "ren-brain", version: manifest.version },
      config: { content: config },
      // oxlint-disable-next-line ren/no-comments -- Ren gives the models. OpenCode's own list takes 10 MB of the 128 MB that a Durable Object has.
      models: { fetch: false, snapshot: false },
    }
    return OpenCodeServer.make(
      (replacements) =>
        createEmbeddedRoutes(ServerWorkerd.serverOptions(serverOptions), [
          ...replacements,
          ...ServerWorkerd.replacements(serverOptions),
          // oxlint-disable-next-line ren/no-comments -- OpenCode would move the object's only alarm, which runs sync and crash recovery.
          Workspace.node.replace(Workspace.configured({ keepWarm: 0, pollInterval: null })),
          ...Option.match(connections, {
            onNone: () => [],
            onSome: RenWorkspaceDriver.replacements,
          }),
        ]).pipe(Layer.provide(HttpServer.layerServices)),
      endpoints,
      refreshKey,
      connections,
      {
        saved: Option.map(settings, (each) => each.saved),
        apps,
        channels,
        ren,
        egress: options.egress,
        notes: [keysNote, backgroundNote],
        sources: options.sources,
        beforeResume: options.beforeResume,
        turns: options.turns,
        confinement: options.confinement,
        previews: options.previews,
        directoryOf: (sessionId) => `/workspace/${sessionId}`,
        ...(Option.isSome(claude) && { claude: claude.value.host }),
      },
    )
  })

export const layer = (storage: DurableObjectStorage, fetch: EgressFetch.Fetch) =>
  Layer.unwrap(Effect.map(Effect.serviceOption(ClaudeContainer.Service), (claude) => layerWith(storage, fetch, claude)))
