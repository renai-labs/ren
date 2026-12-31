export * as SessionNote from "./session-note.js"

import { DateTime, Option, Predicate, Schema } from "effect"
import { SessionMessage } from "./session/message.js"

export const source = "ren.note"

// oxlint-disable-next-line ren/no-comments -- For each note that continues a turn.
const Turn = Schema.Struct({
  turn: Schema.optionalKey(SessionMessage.ID).annotate({
    description:
      "The last message of a person that the interrupted turn had. The note continues only this turn: a newer message of a person ends it.",
  }),
})

export const Info = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("brainReplaced"),
    stoppedSubagents: Schema.Array(Schema.String),
    isFilesLost: Schema.Boolean,
    ...Turn.fields,
  }),
  Schema.Struct({ type: Schema.Literal("messagesLost"), after: Schema.DateTimeUtcFromString }),
  Schema.Struct({
    type: Schema.Literal("turnStopped"),
    reason: Schema.Literals(["machineLostTwice", "tooManyTries"]),
  }),
  Schema.Struct({ type: Schema.Literal("deviceIsBack"), name: Schema.String, ...Turn.fields }),
  Schema.Struct({
    type: Schema.Literal("handReplaced"),
    work: Schema.Literals(["moved", "lost", "kept"]).annotate({
      description: "`kept`: it could not move, and the old device has it for 7 more days.",
    }),
    because: Schema.optionalKey(
      Schema.Literals(["tooLarge", "noSpace", "sameName", "oldCode", "noAnswer", "repository", "failed"]),
    ),
    renamedFolder: Schema.optionalKey(Schema.String).annotate({
      description: "Where the folder is that the chat had on the new device before its work arrived.",
    }),
    from: Schema.optionalKey(Schema.String).annotate({
      description: "The device that the chat had left before, with files on it. Without it: the chat’s own device.",
    }),
    leftBehind: Schema.optionalKey(Schema.Array(Schema.String)).annotate({
      description: "Of `moved`: the work that Ren cannot carry. The old device has it for 7 more days.",
    }),
    hasEnded: Schema.optionalKey(Schema.Literal(true)).annotate({
      description: "Of `lost`: the days in which the old device kept the work are over.",
    }),
  }),
  Schema.Struct({
    type: Schema.Literal("handChanged"),
    name: Schema.String,
    folder: Schema.NullOr(Schema.String).annotate({ description: "Null for a chat that has no device now." }),
    work: Schema.Literals(["moved", "leftBehind"]),
    from: Schema.String,
    renamedFolder: Schema.NullOr(Schema.String).annotate({
      description: "Where an older folder of the chat on the new device is now.",
    }),
    leftBehind: Schema.Array(Schema.String),
    keysNotAvailable: Schema.Array(Schema.String),
    appsNotAvailable: Schema.Array(Schema.String),
    by: Schema.Literals(["person", "agentAsked", "agentOffline", "ren"]),
    person: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("moveEnded"),
    name: Schema.String.annotate({ description: "The device that the chat did not reach." }),
    from: Schema.String.annotate({ description: "The device that the chat still has." }),
    reason: Schema.NullOr(Schema.String).annotate({ description: "Null: a person ended the move." }),
  }),
]).annotate({
  identifier: "SessionNote.Info",
  description: "The agent reads a text made from it. The app shows it as a marker.",
})
export type Info = typeof Info.Type

const decodeTurn = Schema.decodeUnknownOption(Turn)

// oxlint-disable-next-line ren/no-comments -- Of a stored note, also one whose type this code does not know.
export const turnOf = (note: Schema.Json) =>
  Option.flatMap(decodeTurn(note), (found) => Option.fromUndefinedOr(found.turn))

const cutOff = "The command that was running may not have finished, and its output is lost."

const checkFirst = "Check what is there before you continue."

const filesGone = "Files that were only on the old device can be gone."

// oxlint-disable-next-line ren/no-comments -- A model or a person wrote the title. The quotes keep it apart from Ren's own words.
const quoted = (title: string) => JSON.stringify(title.slice(0, 80))

const replacedText = (note: Extract<Info, { readonly type: "brainReplaced" }>) =>
  [
    note.isFilesLost ? "Ren replaced your device with a new one." : "Ren restarted this chat.",
    cutOff,
    ...(note.isFilesLost ? [filesGone] : []),
    ...(note.stoppedSubagents.length > 0
      ? [`These subagents stopped too: ${note.stoppedSubagents.map(quoted).join(", ")}.`]
      : []),
    checkFirst,
  ].join(" ")

const reasons = {
  tooLarge: "it is more than 500 MB",
  noSpace: "the new device has no space for it",
  sameName: "two of its files have one name on the new device",
  oldCode: "the old device has older code",
  noAnswer: "a device did not answer in time",
  repository: "a repository could not be downloaded",
  failed: "it could not be copied",
} as const

const replacedHandText = (note: Extract<Info, { readonly type: "handReplaced" }>) => {
  if (note.work === "lost" && note.hasEnded)
    return "The old device of this chat is gone, with the work that it still kept."
  if (note.work === "lost") return "This chat has a new device. Files from the old one are gone."
  if (note.work === "kept")
    return `This chat has a new device. Your unpushed work did not move, because ${reasons[note.because ?? "failed"]}. The old device keeps it for 7 days, and a person can try again while this chat is idle.`
  return [
    "This chat has a new device. Your unpushed work moved with it. Ignored files, installed packages and running commands did not.",
    ...(note.leftBehind?.length
      ? [
          `Ren could not move these: ${listed(note.leftBehind)}. Only the old device has them, and it keeps them for 7 days.`,
        ]
      : []),
    ...(note.renamedFolder
      ? [`The folder that this chat had there is now ${JSON.stringify(note.renamedFolder)}.`]
      : []),
  ].join(" ")
}

const movedNotText = (note: Extract<Info, { readonly type: "moveEnded" }>) =>
  [
    Predicate.isNull(note.reason)
      ? `A person ended the move of this chat to ${quoted(note.name)}.`
      : `This chat could not move to ${quoted(note.name)}: ${note.reason}`,
    `It is still on ${quoted(note.from)}, with its files.`,
    Predicate.isNull(note.reason)
      ? "Do not start the move again unless a person asks for it."
      : "Do not start the same move again by yourself. Continue here if you can, or tell the person what is in the way.",
  ].join(" ")

const namesInText = 30

// oxlint-disable-next-line ren/no-comments -- A path must arrive whole, or nobody finds the folder.
const longestName = 1000

// oxlint-disable-next-line ren/no-comments -- A device, a folder and a file have names that a person or a program chose. The quotes keep them apart from Ren's own words.
const listed = (names: ReadonlyArray<string>) =>
  [
    ...names.slice(0, namesInText).map((name) => JSON.stringify(name.slice(0, longestName))),
    ...(names.length > namesInText ? [`and ${names.length - namesInText} more`] : []),
  ].join(", ")

const utcText = (at: DateTime.Utc) =>
  `${DateTime.formatUtc(at, { locale: "en-GB", dateStyle: "medium", timeStyle: "short" })} UTC`

const afterCopy = "what changed on "

// oxlint-disable-next-line ren/no-comments -- An entry of `leftBehind` for a chat that moved with the last copy of its files.
export const changedAfterCopy = (name: string, copiedAt: DateTime.Utc) =>
  `${afterCopy}${name} after ${utcText(copiedAt)}`

const changedText = (note: Extract<Info, { readonly type: "handChanged" }>) =>
  [
    ...(!note.folder
      ? [`This chat has no device now. Files that are not on GitHub stayed on ${quoted(note.from)}.`]
      : [
          `This chat now runs on ${quoted(note.name)} in ${note.folder}.`,
          note.work === "moved"
            ? "Your unpushed work moved with it. Ignored files, installed packages and running commands did not. A command may have run."
            : `Files that are not on GitHub are still on ${quoted(note.from)}.`,
        ]),
    ...(note.leftBehind.length > 0 ? [`These did not move: ${listed(note.leftBehind)}.`] : []),
    ...(note.renamedFolder ? [`An older folder of this chat is now ${JSON.stringify(note.renamedFolder)}.`] : []),
    ...(note.keysNotAvailable.length > 0 ? [`These keys do not work there: ${listed(note.keysNotAvailable)}.`] : []),
    ...(note.appsNotAvailable.length > 0 ? [`These apps do not work there: ${listed(note.appsNotAvailable)}.`] : []),
  ].join(" ")

const changedSummary = (note: Extract<Info, { readonly type: "handChanged" }>) => {
  if (!note.folder) return "This chat has no device now"
  const stayed = note.leftBehind.find((entry) => entry.startsWith(afterCopy))
  return `This chat now runs on ${note.name} in ${note.folder}${stayed ? `, without ${stayed}` : ""}`
}

// oxlint-disable-next-line ren/no-comments -- `text` is for the agent, `description` for the person.
export const describe = (note: Info): { readonly text: string; readonly description: string } => {
  if (note.type === "brainReplaced")
    return {
      text: replacedText(note),
      description: note.isFilesLost ? "Ren replaced the device" : "Ren restarted this chat",
    }
  if (note.type === "messagesLost") {
    const after = utcText(note.after)
    return {
      text: `Your device was lost before Ren saved your last messages. Messages after ${after} were lost. ${checkFirst}`,
      description: `Messages after ${after} were lost.`,
    }
  }
  if (note.type === "moveEnded")
    return {
      text: movedNotText(note),
      description: `This chat did not move to ${note.name}: ${note.reason ?? "a person ended the move"}`,
    }
  if (note.type === "deviceIsBack")
    return {
      text: `${note.name} is online again. A command that failed when it went offline may have run, completely or in part. ${checkFirst}`,
      description: `${note.name} is online again`,
    }
  if (note.type === "handReplaced") {
    const text = note.from ? `The files that this chat left on ${quoted(note.from)} are gone.` : replacedHandText(note)
    return { text, description: text }
  }
  if (note.type === "handChanged") return { text: changedText(note), description: changedSummary(note) }
  if (note.reason === "tooManyTries")
    return {
      text: "Your turn was interrupted too many times, so Ren stopped it. Commands may have run. Check what is there before you continue.",
      description: "This turn was interrupted too many times. Ren stopped it.",
    }
  return {
    text: `Your device was lost twice, so Ren stopped your turn. ${cutOff} ${filesGone} ${checkFirst}`,
    description: "The device was lost twice. Ren stopped to avoid a loop.",
  }
}

export interface Pending extends Schema.Schema.Type<typeof Pending> {}
export const Pending = Schema.Struct({
  id: SessionMessage.ID.annotate({
    description: "The id of the synthetic message. The brain adds each id once.",
  }),
  text: Schema.String,
  description: Schema.String,
  note: Schema.Json.annotate({
    description: "A SessionNote.Info. The brain copies it into the metadata and does not read it.",
  }),
  continues: Schema.Boolean.annotate({
    description: "True: it starts a turn. False: it waits for the next message.",
  }),
}).annotate({ identifier: "SessionNote.Pending" })
