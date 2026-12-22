import { Spinner } from "@ren/ui/spinner"
import type { ReactNode } from "react"
import { AppearancePreferences } from "../lib/appearance-preferences.js"
import { Preference } from "../lib/preference.js"
import { Logomark } from "../icons/logomark.js"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@ren/ui/input-group"
import { IconArrowUp, IconChevronDown, IconCube, IconPlus } from "@tabler/icons-react"

const tools = { variant: "secondary", size: "icon-sm", className: "rounded-full", disabled: true } as const

export function HomeFrame(props: { children: ReactNode }) {
  const background = Preference.usePreference(AppearancePreferences.newChatBackground)
  return (
    <div data-slot="chat-home" data-background={background} className="relative flex min-h-0 flex-1 flex-col">
      <header data-slot="page-bar" className="flex shrink-0 items-center gap-1" />
      <div className="relative flex flex-1 flex-col items-center justify-center px-6 pt-4">
        <div
          data-slot="chat-home-mark"
          className="pointer-events-none absolute inset-0 flex items-center justify-center"
        >
          <Logomark
            outline
            className="h-[min(40vh,--spacing(84))] w-auto shrink-0 -translate-y-1/4 mask-b-from-25% mask-b-to-72% text-foreground/10"
          />
        </div>
        <div className="relative flex w-full max-w-3xl flex-col gap-2">{props.children}</div>
      </div>
    </div>
  )
}

export function ComposerFrame() {
  return (
    <div data-slot="composer" data-placement="chat" data-blank="true" className="relative flex flex-col gap-2">
      <InputGroup layout="editor" data-shell="false">
        <InputGroupTextarea
          aria-label="Message"
          placeholder="Ask anything, @ to mention"
          readOnly
          rows={1}
          className="max-h-60 min-h-16 px-4 pt-4"
        />
        <InputGroupAddon align="block-end" data-composer-part="toolbar" className="px-3 pt-0 pb-3">
          <InputGroupButton {...tools} data-composer-part="add" aria-label="Add to this chat">
            <IconPlus />
          </InputGroupButton>
          <InputGroupButton data-composer-part="model" size="sm" className="ml-auto font-normal" disabled>
            Choose model
            <IconChevronDown />
          </InputGroupButton>
          <InputGroupButton {...tools} data-composer-part="send" data-filled={false} aria-label="Send">
            <IconArrowUp />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  )
}

export function MessagesSpinner() {
  return (
    <div className="flex min-h-0 flex-1 animate-in items-center justify-center delay-300 duration-200 fade-in-0 fill-mode-backwards motion-reduce:animate-none">
      <Spinner aria-label="Loading messages" className="size-5 text-muted-foreground" />
    </div>
  )
}

export function ChatSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header data-slot="page-bar" className="flex shrink-0 items-center gap-1">
        <span className="flex h-(--ui-ctl) items-center gap-1.5 ps-(--ui-gutter) pe-(--ui-space-lg) ui-label ui-ink-secondary">
          <IconCube className="size-(--ui-icon-sm) ui-ink-muted" />
          Chat
        </span>
      </header>
      <MessagesSpinner />
      <div className="px-(--ui-space-4xl) pb-(--ui-space-2xl)">
        <div data-slot="chat-column" className="mx-auto w-full">
          <ComposerFrame />
        </div>
      </div>
    </div>
  )
}
