export * as DurableObjectOpenCode from "./open-code.js"

import { Workspace } from "@opencode/core/workspace"
import { createEmbeddedRoutes } from "@opencode/server/routes"
import { ServerWorkerd } from "@opencode/server/workerd"
import { Layer, Option } from "effect"
import { HttpServer } from "effect/http"
import manifest from "../../package.json"
import { OpenCodeHarness } from "../harness/opencode/harness.js"
import { OpenCodeServer } from "../harness/opencode/server.js"
import { RenWorkspaceDriver } from "../harness/opencode/workspace-driver.js"

export const layer = (storage: DurableObjectStorage) =>
  OpenCodeHarness.layerWith((endpoints, refreshKey, connections, config, settings, apps, channels, ren, options) => {
    const serverOptions = {
      storage,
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
        sources: options.sources,
        beforeResume: options.beforeResume,
        turns: options.turns,
        confinement: options.confinement,
        directoryOf: (sessionId) => `/workspace/${sessionId}`,
      },
    )
  })
