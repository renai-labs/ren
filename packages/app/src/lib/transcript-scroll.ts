export * as TranscriptScroll from "./transcript-scroll.js"

import { Size } from "@ren/ui/size"
import { scroller } from "@ren/ui/message-scroller"
import { startTransition, useEffect, useEffectEvent, useLayoutEffect, useState, type RefObject } from "react"

export interface Spot {
  readonly row: string
  readonly offset: number
}

const places = new Map<string, ReadonlyArray<Spot>>()

export function usePlace(session: string) {
  const [opening, setOpening] = useState(() => ({ session, place: places.get(session) }))
  if (opening.session !== session) setOpening({ session, place: places.get(session) })
  return opening.place
}

export const keepPlace = (sessionID: string, viewport: HTMLElement) => {
  if (viewport.hasAttribute("data-placing")) return
  places.delete(sessionID)
  if (scroller.atBottom(viewport)) return
  const top = viewport.getBoundingClientRect().top
  const spots: Spot[] = []
  const rows = viewport.querySelectorAll<HTMLElement>("[data-message-id]")
  for (let index = Size.firstBelow(rows, top + 1); index < rows.length && spots.length < 3; index++) {
    const row = rows.item(index)
    const id = row.dataset.messageId
    if (!id || id === "working" || id.startsWith("live:")) continue
    spots.push({ row: id, offset: row.getBoundingClientRect().top - top })
  }
  if (spots.length) places.set(sessionID, spots)
}

const firstRows = 12

export function useOpening(
  blocks: ReadonlyArray<{ readonly key: string }>,
  options: { readonly all: boolean; readonly place: ReadonlyArray<Spot> | undefined },
) {
  const [opened, setOpened] = useState(false)
  useEffect(() => {
    startTransition(() => setOpened(true))
  }, [])
  if (opened || options.all) return 0
  const place = options.place
  const at = place ? blocks.findIndex((block) => place.some((spot) => spot.row === block.key)) : blocks.length
  return Math.max(0, Math.min(at, blocks.length - firstRows))
}

const placeInputs = ["wheel", "touchstart", "keydown", "pointerdown"] as const

const rooms = new Map<string, number>()

// oxlint-disable-next-line ren/no-comments -- A sent message held at the top has room below it for the reply, and MessageScroller drops that room when the chat closes. A reopened chat gets the same room back as padding, which the rows below the last sent message then grow into as before, so the message is where it was left; rows loading above it take none.
function keepRoom(content: HTMLElement, spacer: HTMLElement | null, session: string) {
  let room = rooms.get(session) ?? 0
  let left = room
  rooms.delete(session)
  const apply = () => {
    content.style.paddingBottom = room ? `calc(1.5rem + ${room}px)` : ""
  }
  const rows = () => {
    const users = content.querySelectorAll("[data-message-id^='user']")
    const last = users[users.length - 1]
    return last
      ? content.getBoundingClientRect().bottom - last.getBoundingClientRect().top - room - (spacer?.offsetHeight ?? 0)
      : 0
  }
  if (room) apply()
  const initial = room && room + rows()
  const stop = Size.observe(() => {
    const height = spacer?.offsetHeight ?? 0
    if (room) {
      const next = height ? 0 : Math.max(0, initial - rows())
      if (next !== room) {
        room = next
        apply()
      }
    }
    left = height || room
  }, content)
  return () => {
    stop()
    if (left) rooms.set(session, left)
    content.style.removeProperty("padding-bottom")
  }
}

const givingUpMs = 3000

// oxlint-disable-next-line ren/no-comments -- Restoring: a reopened chat goes back to where it was read, holding that place while the rows above it load, even when MessageScroller first puts the view at the end, until the person scrolls or three seconds pass. Then it hands over to reading and writes the scroll no more; CSS scroll anchoring keeps the place after that.
export function useAtEnd(
  viewport: RefObject<HTMLDivElement | null>,
  place: ReadonlyArray<Spot> | undefined,
  options: {
    readonly view: { readonly sessionID: string }
    readonly more: boolean
    readonly loadingHistory: boolean
    readonly onLoadMore: () => void
  },
) {
  const older = useEffectEvent(() => {
    if (options.more && !options.loadingHistory) options.onLoadMore()
  })
  const [atEnd, setAtEnd] = useState(true)
  const session = options.view.sessionID
  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const content = scroller.content(element)
    if (!content) return
    const spacer = scroller.spacer(content)
    const nearEnd = () => setAtEnd(scroller.gap(element) - (spacer?.offsetHeight ?? 0) <= element.clientHeight / 3)
    const stop = Size.track(element, nearEnd, { content })
    const stopRoom = keepRoom(content, spacer, session)
    const cleanup = () => {
      stop()
      stopRoom()
    }
    if (!place) return cleanup
    element.setAttribute("data-placing", "")
    const hold = () => {
      for (const spot of place) {
        const row = content.querySelector(`[data-message-id="${CSS.escape(spot.row)}"]`)
        if (!row) continue
        const delta = row.getBoundingClientRect().top - element.getBoundingClientRect().top - spot.offset
        if (Math.abs(delta) > 0.5) element.scrollBy({ top: delta, behavior: "instant" })
        element.removeAttribute("data-placing")
        return
      }
      if (element.hasAttribute("data-placing")) older()
    }
    const stopHolding = Size.track(element, hold, { content })
    const settle = () => {
      stopHolding()
      window.clearTimeout(timer)
      element.removeAttribute("data-placing")
      for (const type of placeInputs) window.removeEventListener(type, settle, { capture: true })
    }
    const timer = window.setTimeout(settle, givingUpMs)
    for (const type of placeInputs) window.addEventListener(type, settle, { capture: true, passive: true })
    return () => {
      settle()
      cleanup()
    }
  }, [viewport, place, session])
  return atEnd
}

// oxlint-disable-next-line ren/no-comments -- Hands MessageScroller over to reading after a scroll it did not see coming, such as a Page Up from the composer or a link to a heading, so it stops holding a sent message at the top. MessageScroller takes that from a wheel event and has no other API for it.
export const read = (viewport: HTMLElement) => {
  viewport.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: 0 }))
}
