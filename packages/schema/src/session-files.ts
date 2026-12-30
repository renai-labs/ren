export * as SessionFiles from "./session-files.js"

import { Identifier } from "./identifier.js"

export const MoveID = Identifier.make("smv", "SessionFiles.MoveID")
export type MoveID = typeof MoveID.Type
