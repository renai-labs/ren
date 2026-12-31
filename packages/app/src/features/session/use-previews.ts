import { useTransition } from "react"
import { ChatReact } from "@ren/chat/react"
import { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { toast } from "@ren/ui/sonner"
import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { errorMessage } from "../../lib/errors.js"
import { usePageShown } from "../../lib/use-page-shown.js"
import { PreviewDisplay } from "./preview-display.js"

const noPreviews: ReadonlyArray<Preview.Info> = []

export function usePreviews(root: Session.ID, options: { readonly isSeen?: boolean } = {}) {
  const isPageShown = usePageShown()
  const read = ChatReact.usePreviews(root, { isSeen: isPageShown && options.isSeen === true })
  const previews = Option.getOrUndefined(AsyncResult.value(read.result))
  return { previews: previews ?? noPreviews, isLoaded: previews !== undefined, refresh: read.refresh }
}

type Named = Pick<Preview.Info, "id" | "kind" | "name" | "address"> & { readonly detail?: string | null }

const sentence = (text: string) => (/[.!?]$/u.test(text) ? text : `${text}.`)

const titled = (preview: Named) =>
  Preview.isDevice(preview.kind)
    ? `the ${PreviewDisplay.kind(preview)} ${preview.name}`
    : `${preview.name} at ${preview.address}`

const capitalized = (text: string) => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`

export function useAsk(root: Session.ID) {
  const prompt = ChatReact.usePrompt(root)
  const [isBusy, start] = useTransition()
  return {
    isBusy,
    ask: (text: string) =>
      start(async () => {
        await prompt({ id: SessionMessage.ID.create(), text, delivery: "steer" }).catch((error: unknown) =>
          toast.error("Could not send your message", { description: errorMessage(error) }),
        )
      }),
  }
}

export function usePreviewActions(root: Session.ID) {
  const refresh = ChatReact.usePreviews(root, { isSeen: false }).refresh
  const checkPreview = ChatReact.useAction(root, (opened, id: Preview.ID) => opened.checkPreview(id))
  const stopPreview = ChatReact.useAction(root, (opened, id: Preview.ID) => opened.stopPreview(id))
  const { ask, isBusy: isAsking } = useAsk(root)
  const [isWorking, start] = useTransition()
  return {
    isBusy: isAsking || isWorking,
    checkAgain: (preview: Named, onChecked?: () => void) =>
      start(async () => {
        await checkPreview(preview.id).then(onChecked, (error: unknown) =>
          toast.error(`Couldn’t check ${preview.name}`, { description: errorMessage(error) }),
        )
        refresh()
      }),
    stop: (preview: Named) =>
      start(async () => {
        await stopPreview(preview.id).catch((error: unknown) =>
          toast.error(`Couldn’t stop ${preview.name}`, { description: errorMessage(error) }),
        )
        refresh()
      }),
    recover: (preview: Named) =>
      ask(
        [
          `${capitalized(titled(preview))} stopped working.`,
          preview.detail ? sentence(preview.detail) : undefined,
          "Find out why, fix it and show me the preview again.",
        ]
          .filter(Boolean)
          .join(" "),
      ),
    // oxlint-disable-next-line ren/no-comments -- The agent knows which devices this chat may move to, and what such a move leaves behind.
    moveAway: (preview: Named) =>
      ask(
        `The device of ${preview.name} is offline. Which other device could this chat use, and what would stay behind? Ask me before you move the chat.`,
      ),
    restart: (preview: Named) => ask(`Start ${titled(preview)} again and show me the preview.`),
  }
}
