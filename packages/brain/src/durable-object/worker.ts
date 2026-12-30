import type { FrontDoor } from "./front-door.js"

export { BrainObject } from "./brain-object.js"
export { ClaudeModel } from "./claude-model.js"

// oxlint-disable-next-line import/no-default-export -- workerd loads the worker's default export
export default {
  fetch: async (request, env) => (await import("./front-door.js")).FrontDoor.fetch(request, env),
} satisfies ExportedHandler<FrontDoor.Bindings>
