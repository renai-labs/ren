import { Host } from "@ren/annotations/host"
import type { Protocol } from "@ren/annotations/protocol"
import { type RefObject, useEffect, useEffectEvent, useRef, useState } from "react"

export function useAnnotations(
  frame: RefObject<HTMLIFrameElement | null>,
  origin: string,
  input: Required<Omit<Host.Callbacks, "onHover" | "onReady">> & {
    readonly mode: Protocol.Mode
    readonly pins: ReadonlyArray<Protocol.Pin>
    readonly edits: ReadonlyArray<Protocol.Edit>
    readonly focus: { readonly id: string; readonly key: string } | undefined
  },
) {
  const host = useRef<Host.Interface>(undefined)
  const [isReady, setIsReady] = useState(false)
  const latest = useEffectEvent(() => input)
  useEffect(() => {
    const element = frame.current
    if (!element) return
    const made = Host.make({
      frame: element,
      origin,
      onReady: (location) => {
        setIsReady(true)
        latest().onRoute(location)
      },
      onRoute: (location) => latest().onRoute(location),
      onSelected: (selection) => latest().onSelected(selection),
      onSourceFound: (target) => latest().onSourceFound(target),
      onSelectionMoved: (rect) => latest().onSelectionMoved(rect),
      onTextEdited: (edit) => latest().onTextEdited(edit),
      onPinPressed: (id) => latest().onPinPressed(id),
      onResolved: (resolution) => latest().onResolved(resolution),
      onEscape: () => latest().onEscape(),
      onUnavailable: (reason) => {
        setIsReady(false)
        latest().onUnavailable(reason)
      },
    })
    host.current = made
    return () => {
      made.dispose()
      host.current = undefined
      setIsReady(false)
    }
  }, [frame, origin])
  const pins = JSON.stringify(input.pins)
  const edits = JSON.stringify(input.edits)
  const { focus, mode } = input
  useEffect(() => host.current?.setMode(mode), [origin, mode])
  useEffect(() => host.current?.setPins(latest().pins), [origin, pins])
  useEffect(() => host.current?.setEdits(latest().edits), [origin, edits])
  useEffect(() => {
    if (focus?.id) host.current?.focus(focus.id)
  }, [origin, focus?.id, focus?.key])
  return { host, isReady }
}
