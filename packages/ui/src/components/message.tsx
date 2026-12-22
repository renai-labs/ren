import { part, variantPart } from "../lib/part.js"

const Message = variantPart<"div", { align: "start" | "end" }>(
  "div",
  "message",
  { align: "start" },
  "group/message relative flex w-full min-w-0 gap-2 text-sm data-[align=end]:flex-row-reverse",
)

const MessageAvatar = part(
  "div",
  "message-avatar",
  "flex w-fit min-w-8 shrink-0 items-center justify-center self-end overflow-hidden rounded-full bg-muted group-has-[[data-slot=message-footer]]/message:-translate-y-8",
)
const MessageContent = part(
  "div",
  "message-content",
  "flex w-full min-w-0 flex-col gap-2.5 wrap-break-word group-data-[align=end]/message:*:data-slot:self-end",
)
const MessageHeader = part(
  "div",
  "message-header",
  "flex max-w-full min-w-0 items-center px-3 text-xs font-medium wrap-anywhere text-muted-foreground group-has-[[data-variant=ghost]]/message:px-0",
)
const MessageFooter = part(
  "div",
  "message-footer",
  "flex max-w-full min-w-0 items-center px-3 text-xs font-medium text-muted-foreground group-data-[align=end]/message:justify-end group-has-[[data-variant=ghost]]/message:px-0",
)

export { Message, MessageAvatar, MessageContent, MessageFooter, MessageHeader }
