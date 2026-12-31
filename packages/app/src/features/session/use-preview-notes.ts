import type { Protocol } from "@ren/annotations/protocol"
import { Target } from "@ren/annotations/target"
import { Composer, PreviewNotes } from "@ren/chat"
import type { Preview } from "@ren/schema/preview"
import type { PreviewNote } from "@ren/schema/preview-note"
import { Struct } from "effect"
import { Drafts } from "../../lib/drafts.js"
import type { NotesInfo } from "./notes-context.js"

const pinOf = (note: PreviewNote.Info, state: Protocol.Pin["state"], focused: string | undefined): Protocol.Pin => ({
  id: note.id,
  number: note.number,
  target: note.target,
  state,
  isActive: note.id === focused,
})

const issueOf = (resolution: Protocol.Resolution): PreviewNote.Issue | undefined => {
  if (resolution.status === "ambiguous") return { status: "ambiguous" }
  if (resolution.status === "missing") return { status: "missing" }
  if (resolution.status !== "changed") return undefined
  return { status: "changed", ...(resolution.current !== undefined && { current: resolution.current }) }
}

const titleOf = (preview: Pick<Preview.Info, "name">, target: PreviewNote.Target, edit?: PreviewNote.Info["edit"]) =>
  `${preview.name} · ${Target.describe(edit ? { role: target.role, label: "" } : target)}`

export function usePreviewNotes(notes: NotesInfo, preview: Preview.Info, mode: Protocol.Mode) {
  const store = notes.store
  const drafted = Drafts.useValue(store, (draft) => draft.quotes)
  const drafts = PreviewNotes.drafts(drafted ?? []).filter((note) => note.previewID === preview.id)
  const draftIds = new Set<string>(drafts.map((note) => note.id))
  const open =
    mode === "comment"
      ? [...notes.submitted.values()]
          .filter((each) => each.status === "open")
          .map((each) => each.quote.note)
          .filter((note) => note.previewID === preview.id && !draftIds.has(note.id))
      : []
  const change = (id: string, next: (quote: Composer.Quote) => Composer.Quote) =>
    store.update((draft) => Composer.withQuoteChanged(draft, id, next))
  const add = (
    target: PreviewNote.Target,
    words: { readonly comment?: string; readonly edit?: PreviewNote.Info["edit"] },
  ) => {
    const id = PreviewNotes.createID()
    store.update((draft) =>
      Composer.withQuote(draft, {
        id,
        text: titleOf(preview, target, words.edit),
        ...(words.comment && { comment: words.comment }),
        note: {
          id,
          number: PreviewNotes.nextNumber(Composer.quotes(draft), notes.submitted),
          previewID: preview.id,
          preview: preview.name,
          target,
          ...(words.edit && { edit: words.edit }),
        },
      }),
    )
    notes.onFocus(id)
  }
  return {
    drafts,
    pins: [
      ...drafts.map((note) => pinOf(note, "draft", notes.focus?.id)),
      ...open.map((note) => pinOf(note, "open", notes.focus?.id)),
    ],
    edits: drafts.flatMap((note) => (note.edit ? [{ id: note.id, target: note.target, ...note.edit }] : [])),
    comment: (target: PreviewNote.Target, comment: string) => add(target, { comment }),
    edit: (edit: Protocol.TextEdit) => {
      const known = edit.id
      if (edit.before === edit.after) {
        if (known) store.update((draft) => Composer.withoutQuote(draft, known))
        return
      }
      const words = { before: edit.before, after: edit.after }
      if (!known) return add(edit.target, { edit: words })
      change(known, (quote) =>
        quote.note ? Struct.assign(quote, { note: Struct.assign(quote.note, { edit: words }) }) : quote,
      )
    },
    reattach: (id: string, target: PreviewNote.Target) => {
      change(id, (quote) =>
        PreviewNotes.withTarget(quote, { text: titleOf(preview, target, quote.note?.edit), target }),
      )
      notes.onReattach(undefined)
      notes.onFocus(id)
    },
    sendWithoutPin: (id: string) => {
      change(id, PreviewNotes.withoutPin)
      notes.onReattach(undefined)
      notes.onChat()
    },
    resolve: (resolution: Protocol.Resolution) => {
      if (resolution.reason) return
      change(resolution.id, (quote) => PreviewNotes.withIssue(quote, issueOf(resolution)))
    },
  }
}
