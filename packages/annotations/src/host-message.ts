export * as HostMessage from "./host-message.js"

import type { Protocol } from "./protocol.js"
import type { Target } from "./target.js"

type Fields = Readonly<Record<string, unknown>>

const isRecord = (value: unknown): value is Fields =>
  typeof value === "object" && Boolean(value) && !Array.isArray(value)
const isString = (value: unknown) => typeof value === "string"
const isOptionalString = (value: unknown) => ["undefined", "string"].includes(typeof value)

const isTarget = (value: unknown): value is Target.Info =>
  isRecord(value) &&
  [value.route, value.role, value.label].every(isString) &&
  [value.stableId, value.selector].every(isOptionalString) &&
  (!value.parent ||
    (isRecord(value.parent) &&
      [value.parent.role, value.parent.label].every(isString) &&
      isOptionalString(value.parent.stableId)))

const isPin = (value: unknown): value is Protocol.Pin =>
  isRecord(value) && isString(value.id) && typeof value.number === "number" && isTarget(value.target)

const isEdit = (value: unknown): value is Protocol.Edit =>
  isRecord(value) && [value.id, value.before, value.after].every(isString) && isTarget(value.target)

const rules: Readonly<Record<string, (message: Fields) => boolean>> = {
  hello: () => true,
  selectParent: () => true,
  clearSelection: () => true,
  mode: (message) => ["cursor", "comment", "text"].some((mode) => mode === message.mode),
  pins: (message) => Array.isArray(message.pins) && message.pins.every(isPin),
  edits: (message) => Array.isArray(message.edits) && message.edits.every(isEdit),
  focus: (message) => isString(message.id),
  navigate: (message) => ["back", "forward", "reload"].some((direction) => direction === message.direction),
  goTo: (message) => isString(message.path),
}

export const is = (value: unknown): value is Protocol.HostMessage =>
  isRecord(value) && value.annotations === 1 && typeof value.type === "string" && rules[value.type]?.(value) === true
