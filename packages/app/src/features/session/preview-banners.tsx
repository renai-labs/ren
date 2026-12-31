import type { ReactNode } from "react"
import type { PreviewNote } from "@ren/schema/preview-note"
import { IconPin } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"

export function PreviewBanner(props: { icon?: ReactNode; children: ReactNode; actions: ReactNode }) {
  return (
    <output className="flex min-h-10 shrink-0 flex-wrap items-center gap-x-2 border-t px-3 py-1 text-xs">
      {props.icon ?? <IconPin aria-hidden className="size-3.5 shrink-0 text-chart-3" />}
      <span className="min-w-0 flex-1">{props.children}</span>
      {props.actions}
    </output>
  )
}

export function PreviewBanners(props: {
  reattaching: PreviewNote.Info | undefined
  elsewhere: PreviewNote.Info | undefined
  blocked: boolean
  onSendWithoutPin: (id: string) => void
  onCancel: () => void
  onGoTo: (note: PreviewNote.Info) => void
  onDismiss: () => void
}) {
  const { reattaching, elsewhere } = props
  const dismiss = (
    <Button variant="ghost" size="sm" onClick={props.onDismiss}>
      Dismiss
    </Button>
  )
  if (reattaching)
    return (
      <PreviewBanner
        actions={
          <>
            <Button variant="ghost" size="sm" onClick={() => props.onSendWithoutPin(reattaching.id)}>
              Send without pin
            </Button>
            <Button variant="ghost" size="sm" onClick={props.onCancel}>
              Cancel
            </Button>
          </>
        }
      >
        Select the element for note {reattaching.number}, or send it as a plain message.
      </PreviewBanner>
    )
  if (elsewhere)
    return (
      <PreviewBanner
        actions={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                props.onDismiss()
                props.onGoTo(elsewhere)
              }}
            >
              Go to page
            </Button>
            {dismiss}
          </>
        }
      >
        Note {elsewhere.number} is on {elsewhere.target.route}.
      </PreviewBanner>
    )
  if (!props.blocked) return null
  return (
    <PreviewBanner actions={dismiss}>
      This app doesn’t allow comments on its elements. You can use it, and write to Ren in the chat.
    </PreviewBanner>
  )
}
