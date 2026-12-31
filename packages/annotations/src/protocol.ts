export * as Protocol from "./protocol.js"

import { Schema } from "effect"
import { Target } from "./target.js"

const Id = Schema.String.check(Schema.isMaxLength(200))
const Text = Schema.String.check(Schema.isMaxLength(2000))

export const Rect = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
})
export type Rect = typeof Rect.Type

export const Location = Schema.Struct({
  path: Schema.String.check(Schema.isMaxLength(500)),
  title: Schema.String.check(Schema.isMaxLength(200)),
  canGoBack: Schema.optionalKey(Schema.Boolean),
  canGoForward: Schema.optionalKey(Schema.Boolean),
})
export type Location = typeof Location.Type

export const Selection = Schema.Struct({
  target: Target.Info,
  rect: Rect,
  canSelectParent: Schema.Boolean,
})
export type Selection = typeof Selection.Type

export const TextEdit = Schema.Struct({
  id: Schema.optionalKey(Id),
  target: Target.Info,
  before: Text,
  after: Text,
})
export type TextEdit = typeof TextEdit.Type

export const Resolution = Schema.Struct({
  id: Id,
  status: Schema.Literals(["found", "moved", "missing", "ambiguous", "changed"]),
  reason: Schema.optionalKey(Schema.Literals(["route", "hidden"])),
  rect: Schema.NullOr(Rect),
  current: Schema.optionalKey(Text),
})
export type Resolution = typeof Resolution.Type

const version = { annotations: Schema.Literal(1) }

export const PageMessage = Schema.Union([
  Schema.Struct({ ...version, type: Schema.Literal("ready"), loadId: Schema.Finite, location: Location }),
  Schema.Struct({ ...version, type: Schema.Literal("route"), location: Location }),
  Schema.Struct({
    ...version,
    type: Schema.Literal("hover"),
    label: Schema.NullOr(Schema.String.check(Schema.isMaxLength(400))),
  }),
  Schema.Struct({ ...version, type: Schema.Literal("selected"), selection: Selection }),
  Schema.Struct({ ...version, type: Schema.Literal("sourceFound"), target: Target.Info }),
  Schema.Struct({ ...version, type: Schema.Literal("selectionMoved"), rect: Schema.NullOr(Rect) }),
  Schema.Struct({ ...version, type: Schema.Literal("textEdited"), edit: TextEdit }),
  Schema.Struct({ ...version, type: Schema.Literal("pinPressed"), id: Id }),
  Schema.Struct({ ...version, type: Schema.Literal("resolved"), resolution: Resolution }),
  Schema.Struct({ ...version, type: Schema.Literal("escape") }),
  Schema.Struct({ ...version, type: Schema.Literal("unavailable"), reason: Schema.Literal("failed") }),
])
export type PageMessage = typeof PageMessage.Type

export type Mode = "cursor" | "comment" | "text"

export interface Pin {
  readonly id: string
  readonly number: number
  readonly target: Target.Info
  readonly state: "draft" | "open"
  readonly isActive: boolean
}

export interface Edit {
  readonly id: string
  readonly target: Target.Info
  readonly before: string
  readonly after: string
}

export type HostMessage =
  | { readonly type: "hello" }
  | { readonly type: "mode"; readonly mode: Mode }
  | { readonly type: "pins"; readonly pins: ReadonlyArray<Pin> }
  | { readonly type: "edits"; readonly edits: ReadonlyArray<Edit> }
  | { readonly type: "focus"; readonly id: string }
  | { readonly type: "selectParent" }
  | { readonly type: "clearSelection" }
  | { readonly type: "navigate"; readonly direction: "back" | "forward" | "reload" }
  | { readonly type: "goTo"; readonly path: string }
