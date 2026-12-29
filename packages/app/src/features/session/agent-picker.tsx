import { IconChevronDown } from "@tabler/icons-react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { InputGroupButton } from "@ren/ui/input-group"
import { Keyboard } from "../../platform/keyboard.js"
import { ChatKeys } from "./chat-keys.js"

const labelOf = (name: string) => (name === "ren" ? "Ren" : name)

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
  const label = labelOf(props.value)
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
            className="max-w-48 min-w-0 shrink justify-start font-normal text-foreground/90"
          />
        }
      >
        <bdi className="truncate">{label}</bdi>
        {props.locked ? null : <IconChevronDown className="-mr-1 -ml-0.5 text-muted-foreground" />}
      </DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="max-h-80 w-auto max-w-72 min-w-36 overflow-y-auto overscroll-contain"
      >
        <DropdownMenuRadioGroup value={props.value} onValueChange={(name: string) => props.onChange(name)}>
          {props.agents.map((name) => (
            <DropdownMenuRadioItem key={name} value={name} closeOnClick>
              <span className="truncate">{labelOf(name)}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
