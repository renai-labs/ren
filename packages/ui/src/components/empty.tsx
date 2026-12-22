import { mediaPart, part } from "../lib/part.js"

const Empty = part(
  "div",
  "empty",
  "flex w-full min-w-0 flex-1 flex-col items-center justify-center gap-[12px] rounded-xl ui-borderless p-6 text-center text-balance",
)
const EmptyHeader = part("div", "empty-header", "flex max-w-full flex-col items-center gap-1 sm:max-w-sm")

const EmptyMedia = mediaPart("empty-icon", "default", "mb-[4px] ui-ink-muted [&_svg]:size-[20px]! [&_svg]:shrink-0", {
  default: "",
})

const EmptyTitle = part(
  "div",
  "empty-title",
  "font-heading ui-text-regular ui-weight-semibold ui-leading-normal ui-ink-primary wrap-anywhere",
)

const EmptyDescription = part(
  "div",
  "empty-description",
  "ui-body ui-leading-normal text-pretty wrap-anywhere ui-ink-muted [&>a]:underline [&>a]:underline-offset-4 [&>a]:text-(--ui-accent-text)",
)

const EmptyContent = part(
  "div",
  "empty-content",
  "flex w-full max-w-sm min-w-0 flex-col items-center gap-2.5 text-sm ui-text-small text-balance",
)

export { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent, EmptyMedia }
