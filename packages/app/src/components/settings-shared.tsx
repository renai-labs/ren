import {
  IconCornerUpRight,
  IconCrown,
  IconEyeOff,
  IconLayoutSidebarRight,
  IconList,
  IconListDetails,
  IconStack2,
  IconUser,
  IconUserShield,
} from "@tabler/icons-react"
import { Auth } from "@ren/schema/auth"
import { useState } from "react"
import { ChatPreferences } from "../lib/chat-preferences.js"
import { roleLabel } from "../lib/format.js"
import {
  IconActivityCenter,
  IconActivityLeft,
  IconActivityRight,
  IconWidthComfortable,
  IconWidthWide,
} from "../icons/preferences.js"
import { OptionSelect, type ChoiceOption, type SelectControl } from "./option-select.js"
import type { useFieldError } from "./action-form.js"

const roleIcons = { owner: IconCrown, admin: IconUserShield, member: IconUser }

export const roleOptions = Auth.Role.literals.map((value) => ({ value, label: roleLabel[value] }))
export const roles = roleOptions.map(({ value, label }) => ({ value, label, icon: roleIcons[value] }))

export function useSettingsDraft<T extends object>(
  prefix: string,
  init: () => T,
  validation?: ReturnType<typeof useFieldError>,
) {
  const [draft, setDraft] = useState(init)
  const id = (name: string) => `${prefix}-${name}`
  const change =
    <K extends keyof T>(key: K) =>
    (value: T[K]) => {
      validation?.clear()
      setDraft((previous) => ({ ...previous, [key]: value }))
    }
  const input = <K extends keyof T & string>(key: K) => ({
    id: id(key),
    value: draft[key],
    onValueChange: change(key),
    error: validation?.error(id(key)),
  })
  return { draft, id, change, input }
}

export type { ChoiceOption }

export function Choice<V extends string | number>(
  props: SelectControl & {
    label: string
    options: ReadonlyArray<ChoiceOption<V>>
    value: V
    onChange?: ((value: V) => void) | undefined
  },
) {
  const { label, options, onChange, className, ...trigger } = props
  const selected = options.find((option) => option.value === trigger.value)
  return (
    <OptionSelect
      {...trigger}
      items={options}
      onValueChange={onChange}
      aria-label={label}
      className={className ?? "border-transparent text-muted-foreground dark:bg-transparent"}
      align="end"
      contentClassName="w-auto min-w-(--anchor-width)"
    >
      {selected?.icon ? <selected.icon /> : null}
      {selected?.label}
    </OptionSelect>
  )
}

function options<V extends string>(
  preference: { values: readonly V[] },
  labels: Record<NoInfer<V>, [string, ChoiceOption<V>["icon"]]>,
) {
  return preference.values.map((value) => ({ value, label: labels[value][0], icon: labels[value][1] }))
}

export const timelineWidths = options(ChatPreferences.timelineWidth, {
  comfortable: ["Comfortable", IconWidthComfortable],
  wide: ["Wide", IconWidthWide],
})
export const deliveries = options(ChatPreferences.followUp, {
  steer: ["Steer the current turn", IconCornerUpRight],
  queue: ["Queue for the next turn", IconStack2],
})
export const stepPlaces = options(ChatPreferences.steps, {
  panel: ["One line that opens in the side panel", IconLayoutSidebarRight],
  chat: ["One line that opens in the chat", IconListDetails],
  all: ["Every step", IconList],
})
export const backgroundActivities = options(ChatPreferences.backgroundActivity, {
  off: ["Hidden", IconEyeOff],
  left: ["Left", IconActivityLeft],
  center: ["Center", IconActivityCenter],
  right: ["Right", IconActivityRight],
})
