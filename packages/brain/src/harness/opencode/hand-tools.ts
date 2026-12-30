export * as OpenCodeHandTools from "./hand-tools.js"

import { Hand } from "@ren/schema/hand"

// oxlint-disable-next-line ren/no-comments -- The OpenCode tools that reach a session's hand. Before each, the references and the loaded skills are on it.
export const names = Hand.tools
