import type { SpaceInfo } from "@ren/client"
import { AskToJoin } from "../../../../src/features/spaces/ask-to-join.js"
import { useRecorded } from "../../kit/data.js"
import { after, fail, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"
import { clickWhere, holdToast, ids, keys, withAccess } from "./shape.js"

function Shown(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const growth = useRecorded<SpaceInfo>(keys.space(ids.growth))
  const asking = ctx.is("state", "dialog", "typed", "sending", "sent", "failed")
  const cancelling = ctx.is("state", "cancelling", "cancelled", "cancelFailed")
  const access = asking ? "ask" : cancelling ? "requested" : ctx.get<"ask" | "requested" | "closed">("request")
  const space = withAccess({ ...growth, name: ctx.text("name") }, access)
  return (
    <div className="flex min-h-9 items-center text-sm">
      <AskToJoin space={space} size={ctx.get<"default" | "sm">("size")} />
    </div>
  )
}

export default story({
  title: "Ask to join",
  section: "Spaces",
  description:
    "The way into a shared space you can't join directly (AskToJoin): an Ask to join button that opens a dialog with an optional note, or, once asked, Requested with Cancel. It sits in a spaces-table row (small) and on the page of a space you are not in (default size). The space's canRequestJoin and joinRequestId come from GET /spaces; sending is POST /space-join-requests and cancelling POST /space-join-requests/:id/cancel.",
  source: ["packages/app/src/features/spaces/ask-to-join.tsx"],
  dropped:
    "Data (the space arrives as a prop) and Account (the server decides canRequestJoin). After a successful send the button stays until GET /spaces refetches with the request, which this story does not change.",
  controls: {
    request: control.select(
      "Request",
      [
        { value: "ask", label: "Can ask to join" },
        { value: "requested", label: "Request sent (Requested · Cancel)" },
        { value: "closed", label: "Can't ask (renders nothing; the row's height is kept here)" },
      ],
      "ask",
    ),
    size: control.select(
      "Size",
      [
        { value: "sm", label: "Small (spaces table row)" },
        { value: "default", label: "Default (space page)" },
      ],
      "sm",
    ),
    state: control.state([
      { value: "idle", label: "At rest" },
      { value: "dialog", label: "Dialog open" },
      { value: "typed", label: "Dialog with a note" },
      { value: "sending", label: "Sending (button busy)" },
      { value: "sent", label: "Sent: dialog closes (toast)" },
      { value: "failed", label: "Send failed: dialog stays (toast)" },
      { value: "cancelling", label: "Cancelling the request" },
      { value: "cancelled", label: "Request cancelled (toast)" },
      { value: "cancelFailed", label: "Cancel failed (toast)" },
    ]),
    name: control.text("Space name", "Growth"),
    note: control.text(
      "Note",
      "I’m picking up the onboarding experiments next sprint and need the metrics review chats.",
      { multiline: true },
    ),
  },
  presets: [
    { label: "Requested, page size", values: { request: "requested", size: "default" } },
    {
      label: "Long name and note",
      values: { state: "typed", name: text.sentences, note: text.paragraph },
    },
    { label: "Unbreakable name in the title", values: { state: "dialog", name: text.unbreakable } },
    { label: "Right-to-left", values: { state: "typed", name: shape.rtl, note: shape.mixed } },
  ],
  api: (ctx) => ({
    "POST /space-join-requests": ctx.is("state", "sending")
      ? pending
      : ctx.is("state", "failed")
        ? () => after(400, fail("ConflictError", "You already asked to join this space."))
        : () =>
            after(400, {
              id: "sjr_01M8CS00000000000000000001",
              spaceId: ids.growth,
              userId: ids.me,
              name: "QA main-1126",
              email: "qa-main-1126@example.com",
              image: null,
              note: ctx.text("note") || null,
              status: "pending",
              decidedBy: null,
              createdAt: "2026-11-28T09:00:00.000Z",
              decidedAt: null,
            }),
    "POST /space-join-requests/:id/cancel": ctx.is("state", "cancelling")
      ? pending
      : ctx.is("state", "cancelFailed")
        ? () => after(400, fail("NotFoundError", "That request was already answered."))
        : () => after(400, {}),
  }),
  render: (ctx) => <Shown ctx={ctx} />,
  play: async (ctx, play) => {
    if (ctx.is("state", "idle")) return
    if (ctx.is("state", "cancelling", "cancelled", "cancelFailed")) {
      await clickWhere(play, "button", "Cancel")
      if (!ctx.is("state", "cancelling")) await holdToast(play)
      return
    }
    await clickWhere(play, "button", "Ask to join")
    if (ctx.is("state", "dialog")) return
    await play.find("#join-request-note")
    await play.type(ctx.text("note"), "#join-request-note")
    if (ctx.is("state", "typed")) return
    await clickWhere(play, "button", "Send request")
    if (!ctx.is("state", "sending")) await holdToast(play)
  },
})
