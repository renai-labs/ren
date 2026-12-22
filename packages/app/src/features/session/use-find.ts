import { TimelineRow, TimelineSearch } from "@ren/chat"
import type { SessionMessage } from "@ren/schema/session/message"
import { useFindResults, type FindBarProps } from "@ren/ui/find-bar"
import { Keyboard } from "../../platform/keyboard.js"

export function useFind(input: {
  messages: ReadonlyArray<SessionMessage.Info>
  rows: ReadonlyArray<TimelineRow.Row>
  more: boolean
  loadingHistory: boolean
  onSearchEarlier: () => void
}): FindBarProps | undefined {
  const { search, match, onKeyDown } = useFindResults((query) => TimelineSearch.matches(input.messages, query))
  Keyboard.useKeyDown(onKeyDown)
  if (!search) return
  const row =
    match &&
    input.rows.find((each) =>
      match.role === "user"
        ? each._tag === "UserMessage" && each.userMessageID === match.messageID
        : each._tag === "AssistantPart" && each.group.type === "part" && each.group.ref.partID === match.partID,
    )
  return {
    ...search,
    match: match && row ? { row: TimelineRow.key(row), occurrence: match.occurrence } : undefined,
    more: input.more,
    loadingHistory: input.loadingHistory,
    onSearchEarlier: input.onSearchEarlier,
  }
}
