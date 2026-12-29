export * as SessionHand from "./session-hand.js"

import { Identifier } from "./identifier.js"

export const ID = Identifier.make("shd", "SessionHand.ID")
export type ID = typeof ID.Type
