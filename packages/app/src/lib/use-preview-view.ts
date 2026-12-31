import { ChatReact } from "@ren/chat/react"
import type { Preview } from "@ren/schema/preview"
import type { Session } from "@ren/schema/session"
import { Predicate } from "effect"
import { useEffect, useEffectEvent, useState } from "react"

const renewEveryMs = 30_000

const keepHiddenMs = 5 * 60_000

interface Result {
  readonly key: string
  readonly opened?: Preview.Opened
  readonly error?: unknown
}

const isGone = (error: unknown) => Predicate.isTagged(error, "NotFoundError")

export function usePreviewView(
  root: Session.ID,
  preview: Pick<Preview.Info, "id" | "runID">,
  options: { readonly isVisible: boolean; readonly pathOf: () => string | undefined; readonly onLost: () => void },
) {
  const { isVisible } = options
  const openPreview = ChatReact.useAction(root, (opened, input: { id: Preview.ID; path: string | undefined }) =>
    opened.openPreview(input.id, input.path),
  )
  const renewPreview = ChatReact.useAction(root, (opened, input: Preview.RenewInput & { id: Preview.ID }) =>
    opened.renewPreview(input.id, { grantID: input.grantID, isVisible: input.isVisible }),
  )
  const closePreview = ChatReact.useAction(root, (opened, input: Preview.CloseInput & { id: Preview.ID }) =>
    opened.closePreview(input.id, input.grantID),
  )
  const [isWanted, setIsWanted] = useState(isVisible)
  const [attempt, setAttempt] = useState(0)
  const [result, setResult] = useState<Result>()
  if (isVisible && !isWanted) setIsWanted(true)
  const key = `${preview.id}:${preview.runID ?? ""}:${attempt}`
  const current = result?.key === key ? result : undefined
  const grantID = current?.opened?.grantID

  const open = useEffectEvent(() => openPreview({ id: preview.id, path: options.pathOf() }))
  const close = useEffectEvent((id: Preview.ID, grant: Preview.GrantID) =>
    closePreview({ id, grantID: grant }).catch(() => undefined),
  )
  const renew = useEffectEvent((grant: Preview.GrantID) =>
    renewPreview({ id: preview.id, grantID: grant, isVisible }).catch((error: unknown) => {
      if (!isGone(error)) return
      setAttempt((previous) => previous + 1)
      options.onLost()
    }),
  )
  const lose = useEffectEvent(options.onLost)

  useEffect(() => {
    if (isVisible) return
    const timer = setTimeout(() => setIsWanted(false), keepHiddenMs)
    return () => clearTimeout(timer)
  }, [isVisible])

  useEffect(() => {
    if (!isWanted) return
    const view: { isOver: boolean; grantID?: Preview.GrantID } = { isOver: false }
    void open().then(
      (opened) => {
        if (view.isOver) return void close(preview.id, opened.grantID)
        view.grantID = opened.grantID
        setResult({ key, opened })
      },
      (error: unknown) => {
        if (view.isOver) return
        setResult({ key, error })
        lose()
      },
    )
    return () => {
      view.isOver = true
      if (view.grantID) void close(preview.id, view.grantID)
      setResult(undefined)
    }
  }, [isWanted, key, preview.id])

  useEffect(() => {
    if (!grantID) return
    if (isVisible) void renew(grantID)
    const timer = setInterval(() => void renew(grantID), renewEveryMs)
    return () => clearInterval(timer)
  }, [grantID, isVisible])

  return {
    opened: current?.opened,
    error: current?.error,
    reopen: () => setAttempt((previous) => previous + 1),
  }
}
