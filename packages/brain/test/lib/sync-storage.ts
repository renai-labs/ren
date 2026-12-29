export * as SyncStorage from "./sync-storage.js"

import { Shared } from "./shared.js"
import { TestBrain } from "./test-brain.js"

export const worker = "test/lib/sync-storage-worker.ts"

export const turn = async (
  brain: TestBrain.Target,
  behaviour: Parameters<ReturnType<typeof Shared.stub>["script"]>[0] = {},
) => {
  const opened = await TestBrain.make(brain)
  await opened.start()
  const script = Shared.stub().script(behaviour)
  await opened.prompt(`sync ${script.marker}`)
  await opened.opencode.experimental.session.wait({ sessionID: opened.id })
  return opened
}
