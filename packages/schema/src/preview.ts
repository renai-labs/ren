export * as Preview from "./preview.js"

import { Schema } from "effect"
import { Identifier } from "./identifier.js"
import { PreviewNote } from "./preview-note.js"
import { Session } from "./session.js"

export const ID = PreviewNote.PreviewID
export type ID = typeof ID.Type

export const RunID = Identifier.make("run", "Preview.RunID")
export type RunID = typeof RunID.Type

export const GrantID = Identifier.make("pvg", "Preview.GrantID")
export type GrantID = typeof GrantID.Type

export const Kind = Schema.Literals(["web", "artifact", "android", "ios"]).annotate({ identifier: "Preview.Kind" })
export type Kind = typeof Kind.Type

export const isDevice = (kind: Kind): kind is "android" | "ios" => kind === "android" || kind === "ios"

export const State = Schema.Literals([
  "starting",
  "live",
  "sleeping",
  "reconnecting",
  "offline",
  "failed",
  "stopped",
]).annotate({ identifier: "Preview.State" })
export type State = typeof State.Type

export const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }))

export const Path = Schema.String.check(
  Schema.makeFilter(
    (path) => (path.startsWith("/") && !/^\/[/\\]/u.test(path)) || "A path inside the app that starts with one /",
  ),
).annotate({ identifier: "Preview.Path" })
export type Path = typeof Path.Type

export const Name = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(80))

export interface Info extends Schema.Schema.Type<typeof Info> {}
export const Info = Schema.Struct({
  id: ID,
  sessionID: Session.ID.annotate({ description: "The root chat that owns the preview." }),
  kind: Kind,
  name: Schema.String,
  address: Schema.String.annotate({
    description:
      "How people recognize the app, such as `localhost:3000`, or the model of a device. It is no link: only `preview.open` gives one.",
  }),
  path: Schema.String.annotate({ description: "The page that the preview opens first." }),
  state: State,
  detail: Schema.NullOr(Schema.String).annotate({
    description: "Why the preview is in this state, for a person: what failed, who stopped it or what Ren checks.",
  }),
  runID: Schema.NullOr(RunID).annotate({
    description:
      "The running process that the preview reaches. Another process gets another id, also on the same port.",
  }),
  viewers: Schema.Int.annotate({ description: "How many people have the preview open now." }),
  createdAtMs: Schema.Finite,
  presentedAtMs: Schema.Finite.annotate({ description: "When Ren last showed the preview for review." }),
}).annotate({ identifier: "Preview.Info" })

export interface OpenInput extends Schema.Schema.Type<typeof OpenInput> {}
export const OpenInput = Schema.Struct({
  path: Schema.optional(Path).annotate({ description: "The page to open. Defaults to the first page of the preview." }),
  isTab: Schema.optional(Schema.Boolean).annotate({
    description: "The app opens in a browser tab of its own. Nobody renews its access there, so it lasts for an hour.",
  }),
}).annotate({ identifier: "Preview.OpenInput" })

export interface Opened extends Schema.Schema.Type<typeof Opened> {}
export const Opened = Schema.Struct({
  url: Schema.String.annotate({
    description: "Opens the app in this browser, once and within a minute. It is a secret of the person who asked.",
  }),
  origin: Schema.String.annotate({
    description: "The app’s own origin. Copy links from it: each opening checks access.",
  }),
  grantID: GrantID,
  runID: RunID,
  expiresAtMs: Schema.Finite,
}).annotate({ identifier: "Preview.Opened" })

export interface RenewInput extends Schema.Schema.Type<typeof RenewInput> {}
export const RenewInput = Schema.Struct({
  grantID: GrantID,
  isVisible: Schema.Boolean.annotate({
    description: "Whether the person sees the preview now. A hidden preview does not keep a machine awake.",
  }),
}).annotate({ identifier: "Preview.RenewInput" })

export interface CloseInput extends Schema.Schema.Type<typeof CloseInput> {}
export const CloseInput = Schema.Struct({ grantID: GrantID }).annotate({ identifier: "Preview.CloseInput" })
