import { IconChevronDown } from "@tabler/icons-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { InputGroupButton } from "@ren/ui/input-group"
import { Agents } from "../../lib/agents.js"
import { Keyboard } from "../../platform/keyboard.js"
import { ChatKeys } from "./chat-keys.js"

export function AgentPicker(props: {
  agents: ReadonlyArray<string>
  value: string
  locked?: boolean | undefined
  disabled?: boolean | undefined
  onChange: (name: string) => void
  onCycle: (direction: 1 | -1) => void
}) {
  const isFixed = props.locked === true || props.disabled === true
  Keyboard.useKeyDown((event) => {
    const direction = ChatKeys.cycleAgent(event)
    if (!direction || isFixed || props.agents.length === 0) return
    event.preventDefault()
    props.onCycle(direction)
  })
  if (props.agents.length === 0) return null
  const label = Agents.label(props.value)
  const shortcut = ChatKeys.apple ? "⌘." : "Ctrl+."
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        disabled={isFixed}
        render={
          <InputGroupButton
            size="sm"
            title={props.locked ? "This chat keeps its agent" : `Choose agent (${shortcut})`}
            aria-label={`Choose agent, ${label}`}
            className="max-w-48 min-w-0 shrink justify-start font-normal text-foreground/90 @max-md/toolbar:max-w-20 @max-md/toolbar:shrink-0 @max-md/toolbar:px-1.5"
          />
        }
      >
        <bdi className="truncate">{label}</bdi>
        {props.locked ? null : (
          <IconChevronDown className="-mr-1 -ml-0.5 text-muted-foreground @max-md/toolbar:hidden" />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="max-h-80 w-auto max-w-72 min-w-36 overflow-y-auto overscroll-contain"
      >
        <DropdownMenuRadioGroup value={props.value} onValueChange={(name: string) => props.onChange(name)}>
          {props.agents.map((name) => (
            <DropdownMenuRadioItem key={name} value={name} closeOnClick>
              <span className="truncate">{Agents.label(name)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
