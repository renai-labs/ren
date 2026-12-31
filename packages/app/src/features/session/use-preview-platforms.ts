import { useTransition } from "react"
import { ChatReact } from "@ren/chat/react"
import { PreviewPlatform } from "@ren/schema/preview-platform"
import type { Session } from "@ren/schema/session"
import type { SessionHandInfo } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { Option } from "effect"
import { AsyncResult } from "effect/reactivity"
import { useQueryClient } from "@tanstack/react-query"
import { errorMessage } from "../../lib/errors.js"
import { Offers } from "../../lib/offers.js"
import { RouterContext } from "../../lib/router-context.js"
import { useAsk } from "./use-previews.js"

type Readiness = PreviewPlatform.Readiness

const labels = PreviewPlatform.labels

export const stateLabels: Readonly<Record<PreviewPlatform.State, string>> = {
  checking: "Checking…",
  ready: "Ready",
  setupRequired: "Setup required",
  unsupported: "Unsupported",
  unableToVerify: "Unable to verify",
}

const all = (state: PreviewPlatform.State, detail: string | null): ReadonlyArray<Readiness> =>
  PreviewPlatform.Name.literals.map((platform) => ({ platform, state, detail, missing: [] }))

// oxlint-disable-next-line ren/no-comments -- A look at the page wakes no device. Only a person who asks to check does.
const withoutAnswer = (input: { readonly status: SessionHandInfo["state"]["status"]; readonly hasFailed: boolean }) => {
  const { status, hasFailed } = input
  if (status === "asleep") return all("unableToVerify", "The device is asleep.")
  if (status === "offline") return all("unableToVerify", "The device is offline.")
  if (status === "starting") return all("checking", null)
  if (status !== "ready") return all("unableToVerify", "The device is not available.")
  return hasFailed ? all("unableToVerify", "The device did not answer.") : all("checking", null)
}

const requestOf = (readiness: Readiness, device: string) => {
  const place = readiness.platform === "web" ? "on the web" : `on ${labels[readiness.platform]}`
  const why = readiness.detail ? ` ${readiness.detail}` : ""
  switch (readiness.state) {
    case "setupRequired":
      return `Show me the app ${place}. ${device} needs a setup first.${why} Tell me what you would install, and wait for my yes.`
    case "unsupported":
      return `Show me the app ${place}. ${device} can’t do that.${why} Which other device could? Ask me before you move the chat.`
    case "unableToVerify":
      return `Show me the app ${place}. Ren could not check if ${device} can do that.${why} Check it again first, and ask me before you install anything.`
    case "checking":
    case "ready":
      return `Show me the app ${place}.`
  }
}

export function usePreviewPlatforms(root: Session.ID, hand: SessionHandInfo | undefined) {
  const { api } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  const hasDevice = hand !== undefined && hand.hand.placement !== "none"
  const status = hand?.state.status
  const read = ChatReact.usePreviewPlatforms(root, {
    device: hasDevice && status === "ready" ? Offers.keyOf(hand.hand) : undefined,
  })
  const checkAgain = ChatReact.useAction(root, (opened) => opened.checkPreviewPlatforms)
  const { ask, isBusy: isAsking } = useAsk(root)
  const [isChecking, start] = useTransition()
  if (!hasDevice || !status) return null
  const answer = status === "ready" ? Option.getOrUndefined(AsyncResult.value(read.result)) : undefined
  if (answer?.length === 0) return null
  return {
    device: hand.name,
    platforms: answer ?? withoutAnswer({ status, hasFailed: AsyncResult.isFailure(read.result) }),
    isBusy: isAsking || isChecking,
    show: (readiness: Readiness) => ask(requestOf(readiness, hand.name)),
    checkAgain: () =>
      start(async () => {
        await checkAgain().catch((error: unknown) =>
          toast.error(`Couldn’t check ${hand.name}`, { description: errorMessage(error) }),
        )
        read.refresh()
        // ast-grep-ignore: no-manual-invalidation -- the check goes to the brain, not through a generated mutation, and can wake the device
        await queryClient.refetchQueries(api.chat.state.queryOptions({ id: root }))
      }),
  }
}

export type PreviewPlatforms = NonNullable<ReturnType<typeof usePreviewPlatforms>>

export const titleOf = (platforms: PreviewPlatforms) => `Previews on ${platforms.device}`

export const textOf = (readiness: Readiness) => `${labels[readiness.platform]} ${stateLabels[readiness.state]}`
