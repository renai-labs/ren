export * as PreviewDevice from "./preview-device.js"

import { Schema } from "effect"
import { Identifier } from "./identifier.js"

export const EmulatorSerial = Schema.String.check(Schema.isPattern(/^emulator-\d{4,5}$/u)).annotate({
  identifier: "PreviewDevice.EmulatorSerial",
  description: "The adb serial of an Android emulator, such as emulator-5554. A phone on a cable has another form.",
})

export const SimulatorID = Schema.String.check(
  Schema.isPattern(/^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/u),
).annotate({
  identifier: "PreviewDevice.SimulatorID",
  description: "The UDID of an iOS simulator, in capital letters.",
})

const longestAppID = 255

export const PackageName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z]\w*(?:\.[A-Za-z]\w*)+$/u),
  Schema.isMaxLength(longestAppID),
).annotate({
  identifier: "PreviewDevice.PackageName",
  description: "The app’s package name, such as com.example.shop.",
})

export const BundleID = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9-]*(?:\.[A-Za-z0-9-]+)+$/u),
  Schema.isMaxLength(longestAppID),
).annotate({ identifier: "PreviewDevice.BundleID", description: "The app’s bundle ID, such as com.example.shop." })

export const Reference = Schema.Union([
  Schema.Struct({
    platform: Schema.Literal("android"),
    id: EmulatorSerial,
    app: Schema.optionalKey(PackageName),
  }),
  Schema.Struct({ platform: Schema.Literal("ios"), id: SimulatorID, app: Schema.optionalKey(BundleID) }),
]).annotate({ identifier: "PreviewDevice.Reference", description: "The one device that a preview reaches." })
export type Reference = typeof Reference.Type

export const path = "/device"

export const PartyID = Identifier.make("pvp", "PreviewDevice.PartyID")
export type PartyID = typeof PartyID.Type

const Unit = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }))
const Step = Schema.Finite.check(Schema.isBetween({ minimum: -1, maximum: 1 }))

export interface Point extends Schema.Schema.Type<typeof Point> {}
export const Point = Schema.Struct({ x: Unit, y: Unit }).annotate({
  identifier: "PreviewDevice.Point",
  description: "A place on the screen as people see it: 0, 0 is its top left corner and 1, 1 its bottom right one.",
})

export const maxTextLength = 300

const Text = Schema.Struct({
  type: Schema.Literal("text"),
  text: Schema.String.check(Schema.isNonEmpty(), Schema.isMaxLength(maxTextLength)),
})
const Button = Schema.Struct({ type: Schema.Literal("button"), button: Schema.Literals(["home", "back"]) })

export const Appearance = Schema.Literals(["light", "dark"]).annotate({ identifier: "PreviewDevice.Appearance" })
export type Appearance = typeof Appearance.Type

const closedSchemes: ReadonlySet<string> = new Set([
  "about:",
  "blob:",
  "content:",
  "data:",
  "file:",
  "intent:",
  "javascript:",
  "vbscript:",
  "view-source:",
])

const isLink = (text: string) => {
  const scheme = /^[!-~]+$/u.test(text) && URL.parse(text)?.protocol
  return scheme ? !closedSchemes.has(scheme) : false
}

export const Link = Schema.String.check(
  Schema.isMaxLength(2000),
  Schema.makeFilter((text) => isLink(text) || "Use a full address, such as https://example.com or myapp://cart."),
).annotate({
  identifier: "PreviewDevice.Link",
  description: "A web address or a deep link of an app, with its scheme. Encode spaces and other special characters.",
})

export const Offer = Schema.Literals(["restartApp", "appearance", "openLink", "shake"]).annotate({
  identifier: "PreviewDevice.Offer",
  description: "A command that not every device can do.",
})
export type Offer = typeof Offer.Type

export const Command = Schema.Union([
  Schema.Struct({ type: Schema.Literal("rotate") }),
  Schema.Struct({ type: Schema.Literal("reload") }),
  Schema.Struct({ type: Schema.Literal("restartDevice") }),
  Schema.Struct({ type: Schema.Literal("restartApp") }),
  Schema.Struct({ type: Schema.Literal("appearance"), appearance: Appearance }),
  Schema.Struct({ type: Schema.Literal("openLink"), url: Link }),
  Schema.Struct({ type: Schema.Literal("shake") }),
]).annotate({ identifier: "PreviewDevice.Command" })
export type Command = typeof Command.Type

export const Touch = Schema.Struct({
  type: Schema.Literal("touch"),
  phase: Schema.Literals(["down", "move", "up"]),
  points: Schema.Array(Point).check(Schema.isMinLength(1), Schema.isMaxLength(2)).annotate({
    description: "Each finger on the screen. For `up`, each finger that leaves it.",
  }),
})

export const Key = Schema.Struct({
  type: Schema.Literal("key"),
  phase: Schema.Literals(["down", "up"]),
  code: Schema.String.check(Schema.isMaxLength(40)).annotate({ description: "The key on the keyboard, as KeyA." }),
  key: Schema.String.check(Schema.isMaxLength(40)).annotate({ description: "What the key types, as a or Enter." }),
})

export const Scroll = Schema.Struct({ type: Schema.Literal("scroll"), at: Point, dx: Step, dy: Step })

export const Input = Schema.Union([Touch, Scroll, Key, Text, Button, ...Command.members]).annotate({
  identifier: "PreviewDevice.Input",
  description: "All that a view can do with the device.",
})
export type Input = typeof Input.Type

export const Action = Schema.Union([
  Schema.Struct({ type: Schema.Literal("look") }),
  Schema.Struct({ type: Schema.Literal("tap"), at: Point }),
  Schema.Struct({ type: Schema.Literal("swipe"), from: Point, to: Point }),
  Schema.Struct({
    type: Schema.Literal("key"),
    key: Schema.Literals(["Enter", "Backspace", "Tab", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"]),
  }),
  Text,
  Button,
  ...Command.members,
  Schema.Struct({ type: Schema.Literal("release") }),
]).annotate({ identifier: "PreviewDevice.Action", description: "What an agent does with the device." })
export type Action = typeof Action.Type

const words = (maximumLength: number) => Schema.String.check(Schema.isMaxLength(maximumLength))

export interface Element extends Schema.Schema.Type<typeof Element> {}
export const Element = Schema.Struct({
  role: words(60),
  label: words(120).annotate({ description: "What the element is called. It never holds what a person typed." }),
  stableId: Schema.optionalKey(words(120)),
  frame: Schema.Struct({ x: Unit, y: Unit, width: Unit, height: Unit }),
}).annotate({ identifier: "PreviewDevice.Element" })

export interface Tree extends Schema.Schema.Type<typeof Tree> {}
export const Tree = Schema.Struct({
  screen: words(200).annotate({ description: "The app in front, as its package. Empty when the device does not say." }),
  elements: Schema.Array(Element),
}).annotate({ identifier: "PreviewDevice.Tree", description: "The accessibility tree of what the screen shows." })

const Turn = Schema.Int.annotate({
  description: "Counts how often the control of the device changed. Input for an older turn does nothing.",
})

export interface Control extends Schema.Schema.Type<typeof Control> {}
export const Control = Schema.Struct({
  turn: Turn,
  holder: Schema.NullOr(
    Schema.Struct({
      kind: Schema.Literals(["you", "person", "agent"]),
      name: Schema.NullOr(Schema.String),
      isSamePerson: Schema.Boolean.annotate({ description: "The person who looks holds it in another view." }),
    }),
  ),
  requests: Schema.Array(Schema.Struct({ id: PartyID, name: Schema.NullOr(Schema.String) })).annotate({
    description: "Who asks for control. Only the holder sees them. A name that is null is the agent.",
  }),
  isRequested: Schema.Boolean.annotate({ description: "Whether this view asked for control and still waits." }),
}).annotate({ identifier: "PreviewDevice.Control" })

export const FromViewer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("input"), turn: Turn, input: Input }),
  Schema.Struct({ type: Schema.Literal("take") }),
  Schema.Struct({ type: Schema.Literal("request") }),
  Schema.Struct({ type: Schema.Literal("release") }),
  Schema.Struct({ type: Schema.Literal("give"), to: PartyID }),
  Schema.Struct({ type: Schema.Literal("decline"), to: PartyID }),
  Schema.Struct({ type: Schema.Literal("inspect"), isOn: Schema.Boolean }),
  Schema.Struct({ type: Schema.Literal("read"), id: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("seen"), byteCount: Schema.Int }).annotate({
    description: "How many bytes of video this view got so far. A view that falls behind skips to a newer picture.",
  }),
]).annotate({ identifier: "PreviewDevice.FromViewer" })
export type FromViewer = typeof FromViewer.Type

export const Turned = Schema.Literals(["landscape_left", "landscape_right", "portrait_upside_down"])
export type Turned = typeof Turned.Type

export const ToViewer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("control"), control: Control }),
  Schema.Struct({ type: Schema.Literal("picture"), turned: Schema.NullOr(Turned) }).annotate({
    description: "How the view turns the video to show the screen upright. Null: the video is upright.",
  }),
  Schema.Struct({ type: Schema.Literal("connection"), isConnected: Schema.Boolean }),
  Schema.Struct({
    type: Schema.Literal("offers"),
    offers: Schema.Array(Offer),
    appearance: Schema.NullOr(Appearance),
  }).annotate({ description: "What this device can do beyond the usual, as the device itself said." }),
  Schema.Struct({ type: Schema.Literal("tree"), id: Schema.Int, tree: Schema.NullOr(Tree) }),
  Schema.Struct({ type: Schema.Literal("failed"), message: Schema.String }),
]).annotate({ identifier: "PreviewDevice.ToViewer" })
export type ToViewer = typeof ToViewer.Type

const videoKinds = ["description", "key", "delta"] as const
export type VideoKind = (typeof videoKinds)[number]

const videoHeaderBytes = 9

export interface VideoFrame {
  readonly kind: VideoKind
  readonly timestampUs: number
  readonly bytes: Uint8Array
}

export const encodeVideo = (frame: VideoFrame) => {
  const encoded = new Uint8Array(videoHeaderBytes + frame.bytes.length)
  const view = new DataView(encoded.buffer)
  view.setUint8(0, videoKinds.indexOf(frame.kind))
  view.setFloat64(1, frame.timestampUs)
  encoded.set(frame.bytes, videoHeaderBytes)
  return encoded
}

export interface ReceivedFrame extends VideoFrame {
  readonly bytes: Uint8Array<ArrayBuffer>
}

export const decodeVideo = (encoded: ArrayBuffer): ReceivedFrame | undefined => {
  if (encoded.byteLength <= videoHeaderBytes) return undefined
  const view = new DataView(encoded)
  const kind = videoKinds[view.getUint8(0)]
  return kind && { kind, timestampUs: view.getFloat64(1), bytes: new Uint8Array(encoded, videoHeaderBytes) }
}
