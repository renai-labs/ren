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
import { useState, type ComponentType } from "react"
import { toast } from "@ren/ui/sonner"
import { Button } from "@ren/ui/button"
import { cn } from "cn"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ren/ui/dialog"
import { Field, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@ren/ui/select"
import { Spinner } from "@ren/ui/spinner"
import { Switch } from "@ren/ui/switch"
import { roleLabel, type Role, formText } from "../lib/format.js"
import {
  IconActivityCenter,
  IconActivityLeft,
  IconActivityRight,
  IconWidthComfortable,
  IconWidthWide,
} from "../icons/preferences.js"
import { Theme } from "./theme.js"
import { RouterContext } from "../lib/router-context.js"

const roleList: ReadonlyArray<Role> = ["owner", "admin", "member"]

const roleIcons = { owner: IconCrown, admin: IconUserShield, member: IconUser }

export const roles = roleList.map((role) => ({
  value: role,
  label: roleLabel[role],
  icon: roleIcons[role],
}))

export const roleOptions = roles.map((role) => ({ value: role.value, label: role.label }))

export type ChoiceOption<V> = {
  readonly value: V
  readonly label: string
  readonly icon?: ComponentType<{ className?: string }> | undefined
}

export function Choice<V extends string | number>(props: {
  label: string
  options: ReadonlyArray<ChoiceOption<V>>
  value: V
  disabled?: boolean | undefined
  size?: "sm" | undefined
  className?: string | undefined
  onChange?: ((value: V) => void) | undefined
}) {
  const selected = props.options.find((option) => option.value === props.value)
  return (
    <Select
      items={props.options}
      value={props.value}
      onValueChange={(value) => {
        const option = props.options.find((item) => item.value === value)
        if (option) props.onChange?.(option.value)
      }}
      disabled={props.disabled}
    >
      <SelectTrigger
        aria-label={props.label}
        size={props.size ?? "default"}
        className={props.className ?? "border-transparent text-muted-foreground dark:bg-transparent"}
      >
        <SelectValue>
          {selected?.icon ? <selected.icon /> : null}
          {selected?.label}
        </SelectValue>
      </SelectTrigger>
      <SelectContent align="end" className="w-auto min-w-(--anchor-width)">
        <SelectGroup>
          {props.options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.icon ? <option.icon className="text-foreground" /> : null}
              {option.label}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export const timelineWidths = [
  { value: "comfortable", label: "Comfortable", icon: IconWidthComfortable },
  { value: "wide", label: "Wide", icon: IconWidthWide },
] as const
export const deliveries = [
  { value: "steer", label: "Steer the current turn", icon: IconCornerUpRight },
  { value: "queue", label: "Queue for the next turn", icon: IconStack2 },
] as const
export const stepPlaces = [
  { value: "panel", label: "One line that opens in the side panel", icon: IconLayoutSidebarRight },
  { value: "chat", label: "One line that opens in the chat", icon: IconListDetails },
  { value: "all", label: "Every step", icon: IconList },
] as const
export const backgroundActivities = [
  { value: "off", label: "Hidden", icon: IconEyeOff },
  { value: "left", label: "Left", icon: IconActivityLeft },
  { value: "center", label: "Center", icon: IconActivityCenter },
  { value: "right", label: "Right", icon: IconActivityRight },
] as const

export function PasswordDialog() {
  const { auth } = RouterContext.useRouterContext()
  const [open, setOpen] = useState(false)
  const [error, setError] = useState("")
  const [pending, setPending] = useState(false)
  const [revoke, setRevoke] = useState(true)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Change</DialogTrigger>
      <DialogContent>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            const form = new FormData(event.currentTarget)
            const current = formText(form, "Current password")
            const next = formText(form, "New password")
            if (next.length < 8) {
              setError("Use at least 8 characters for the new password.")
              return
            }
            if (next !== formText(form, "Confirm new password")) {
              setError("The new passwords don’t match.")
              return
            }
            setError("")
            setPending(true)
            void auth
              .changePassword({ currentPassword: current, newPassword: next, revokeOtherSessions: revoke })
              .then(
                (result) => {
                  setPending(false)
                  if (result.error !== null) {
                    setError(result.error.message ?? "Failed to change password")
                    return
                  }
                  setOpen(false)
                  toast.success("Password changed")
                },
                () => {
                  setPending(false)
                  setError("Failed to change password")
                },
              )
          }}
        >
          <DialogHeader>
            <DialogTitle>Change password</DialogTitle>
            <DialogDescription>Confirm your current password, then pick a new one.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            {["Current password", "New password", "Confirm new password"].map((label) => (
              <Field key={label}>
                <FieldLabel htmlFor={label}>{label}</FieldLabel>
                <Input id={label} name={label} type="password" required />
              </Field>
            ))}
            {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the label wraps a Base UI Switch, which renders a button */}
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={revoke} onCheckedChange={setRevoke} />
              Sign out other devices
            </label>
            {error ? <FieldError>{error}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <Button type="submit" disabled={pending}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              Change password
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

const themeCards: ReadonlyArray<{ value: Theme.Preference; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
]

function ThemePreview(props: { tone: "light" | "dark" }) {
  const light = props.tone === "light"
  return (
    <span className={cn("flex flex-1 flex-col gap-1.5 px-3 pt-3", light ? "bg-neutral-50" : "bg-neutral-900")}>
      <span className={cn("mx-auto h-1.5 w-1/2 rounded-full", light ? "bg-neutral-400" : "bg-neutral-600")} />
      <span className={cn("mx-auto -mt-0.5 h-0.5 w-3/4 rounded-full", light ? "bg-neutral-200" : "bg-neutral-800")} />
      <span
        className={cn(
          "flex flex-1 flex-col justify-around divide-y rounded-t-md px-2",
          light ? "divide-neutral-200 bg-white" : "divide-neutral-700 bg-neutral-800",
        )}
      >
        {[0, 1, 2].map((line) => (
          <span key={line} className="flex flex-1 flex-col justify-center gap-1">
            <span className={cn("h-1 w-1/3 rounded-full", light ? "bg-neutral-400" : "bg-neutral-600")} />
            <span className={cn("h-0.5 w-1/2 rounded-full", light ? "bg-neutral-300" : "bg-neutral-700")} />
          </span>
        ))}
      </span>
    </span>
  )
}

export function ThemePicker() {
  const theme = Theme.useTheme()
  return (
    <div className="flex flex-col gap-3 px-4 py-3">
      <span className="text-sm font-medium">Theme</span>
      <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-2">
        {themeCards.map((card) => (
          <Button
            key={card.value}
            variant="ghost"
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a preview card is the radio, as in Ren
            role="radio"
            aria-checked={theme.preference === card.value}
            onClick={() => theme.choose(card.value)}
            className="group h-auto flex-col items-center gap-2 p-0 font-normal text-muted-foreground hover:bg-transparent active:not-aria-[haspopup]:scale-100 aria-checked:font-medium aria-checked:text-foreground"
          >
            <span className="flex h-32 w-full overflow-hidden rounded-lg border group-aria-checked:ring-2 group-aria-checked:ring-foreground">
              {card.value === "system" ? (
                <>
                  <ThemePreview tone="light" />
                  <ThemePreview tone="dark" />
                </>
              ) : (
                <ThemePreview tone={card.value === "light" ? "light" : "dark"} />
              )}
            </span>
            {card.label}
          </Button>
        ))}
      </div>
    </div>
  )
}
