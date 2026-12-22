import { useId, useRef, useState, type ReactNode } from "react"
import { String } from "effect"
import { useNavigate } from "@tanstack/react-router"
import { IconChevronRight, IconCode, IconEye, IconEyeOff } from "@tabler/icons-react"
import { TimelineDetail } from "@ren/chat"
import { Button, IconButton } from "@ren/ui/button"
import { RadioCard, RadioGroup } from "@ren/ui/radio-group"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { Dialog, DialogTrigger } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { Slider } from "@ren/ui/slider"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { Tip } from "@ren/ui/tooltip"
import { cn } from "cn"
import { actionButton, InputField, useSubmission } from "../../components/action-form.js"
import { ConfirmButton } from "../../components/confirm-dialog.js"
import { FormDialogContent } from "../../components/form-dialog-content.js"
import { Page, Row, Rows, Section, StackedRow } from "../../components/page.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { choice, NameRow, setting, SwitchRow, ToggleRow } from "../../components/preference-rows.js"
import type { ChoiceOption } from "../../components/option-select.js"
import { backgroundActivities, deliveries, stepPlaces, timelineWidths } from "../../components/settings-shared.js"
import { ResourceIconPicker } from "../../components/resource-icon-picker.js"
import { Theme } from "../../components/theme.js"
import { TimeZonePicker } from "../../components/time-zone-picker.js"
import {
  IconLetter,
  IconLetterLarge,
  IconLetterLarger,
  IconLetterMedium,
  IconLetterSmall,
} from "../../icons/preferences.js"
import { AppearancePreferences } from "../../lib/appearance-preferences.js"
import { resetSession } from "../../lib/chat.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { reportFailure } from "../../lib/errors.js"
import { formText } from "../../lib/format.js"
import { settingsPages } from "../../lib/page-layout.js"
import { Preference } from "../../lib/preference.js"
import { RouterContext } from "../../lib/router-context.js"
import { TimeZone } from "../../lib/time-zone.js"
import { useMe } from "../../lib/use-me.js"
import { useSignOut } from "../../lib/use-sign-out.js"

function PasswordDialog() {
  const { auth } = RouterContext.useRouterContext()
  const [open, setOpen] = useState(false)
  const [revoke, setRevoke] = useState(true)
  const failure = "Failed to change password"
  const change = useSubmission(
    async (element: HTMLFormElement) => {
      const data = new FormData(element)
      const newPassword = formText(data, "New password")
      if (newPassword.length < 8) return "Use at least 8 characters for the new password."
      if (newPassword !== formText(data, "Confirm new password")) return "The new passwords don’t match."
      const result = await auth.changePassword({
        currentPassword: formText(data, "Current password"),
        newPassword,
        revokeOtherSessions: revoke,
      })
      if (result.error) return result.error.message ?? failure
      setOpen(false)
      toast.success("Password changed")
      return
    },
    () => failure,
  )
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        change.clear()
        setOpen(next)
      }}
    >
      <DialogTrigger render={<Button variant="outline" size="sm" />}>Change</DialogTrigger>
      <FormDialogContent
        title="Change password"
        description="Confirm your current password, then pick a new one."
        submit="Change password"
        pending={change.pending}
        fields="group"
        cancel
        onSubmit={change.onSubmit}
      >
        {["Current password", "New password", "Confirm new password"].map((label) => (
          <InputField key={label} label={label} id={label} name={label} type="password" required />
        ))}
        {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the label wraps a Base UI Switch, which renders a button */}
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={revoke} onCheckedChange={setRevoke} />
          Sign out other devices
        </label>
        {change.error ? <FieldError>{change.error}</FieldError> : null}
      </FormDialogContent>
    </Dialog>
  )
}

function ThemePreview(props: { theme: Theme.Preference }) {
  const tones = props.theme === "system" ? ["light", "dark"] : [props.theme]
  return tones.map((tone) => {
    const light = tone === "light"
    const strong = light ? "bg-neutral-400" : "bg-neutral-600"
    const card = light ? "divide-neutral-200 bg-white" : "divide-neutral-700 bg-neutral-800"
    return (
      <span
        key={tone}
        className={cn("flex flex-1 flex-col gap-1.5 px-3 pt-3", light ? "bg-neutral-50" : "bg-neutral-900")}
      >
        <span className={cn("mx-auto h-1.5 w-1/2 rounded-full", strong)} />
        <span className={cn("mx-auto -mt-0.5 h-0.5 w-3/4 rounded-full", light ? "bg-neutral-200" : "bg-neutral-800")} />
        <span className={cn("flex flex-1 flex-col justify-around divide-y rounded-t-md px-2", card)}>
          {[0, 1, 2].map((line) => (
            <span key={line} className="flex flex-1 flex-col justify-center gap-1">
              <span className={cn("h-1 w-1/3 rounded-full", strong)} />
              <span className={cn("h-0.5 w-1/2 rounded-full", light ? "bg-neutral-300" : "bg-neutral-700")} />
            </span>
          ))}
        </span>
      </span>
    )
  })
}

function LayoutPreview(props: { tabs: boolean }) {
  return (
    <span className="flex flex-1 gap-2 bg-sidebar p-3">
      <span className="flex w-1/4 flex-col gap-1.5 pt-0.5">
        <span className="h-1.5 w-3/4 rounded-full bg-foreground/30" />
        {[0, 1, 2].map((line) => (
          <span key={line} className="h-1 rounded-full bg-foreground/15" />
        ))}
      </span>
      <span className="flex flex-1 flex-col gap-1.5">
        {props.tabs ? (
          <span className="flex gap-1">
            <span className="h-2 w-1/4 rounded-sm bg-foreground/25" />
            <span className="h-2 w-1/4 rounded-sm bg-card" />
            <span className="h-2 w-1/4 rounded-sm bg-card" />
          </span>
        ) : null}
        <span className="flex flex-1 flex-col gap-1.5 rounded-md bg-card p-2">
          <span className="h-1 w-2/3 rounded-full bg-foreground/25" />
          <span className="h-1 w-1/2 rounded-full bg-foreground/15" />
          <span className="mt-auto h-2.5 rounded-sm bg-foreground/15" />
        </span>
      </span>
    </span>
  )
}

function previews<V extends string>(title: string, values: readonly V[], preview: (value: V) => ReactNode) {
  const cards = values.map((value) => ({ value, preview: preview(value) }))
  return (value: V, choose: (value: V) => void) => (
    <div data-setting-row="choices" className="flex items-center justify-between gap-(--ui-space-2xl)">
      <span className="ui-label ui-leading-tight ui-ink-primary">{title}</span>
      <RadioGroup aria-label={title} className="flex w-fit gap-(--ui-space-lg)" value={value} onValueChange={choose}>
        {cards.map((card) => (
          <RadioCard
            key={card.value}
            value={card.value}
            onKeyDown={(event) => {
              if (event.key === "Enter") choose(card.value)
            }}
            className="group h-auto flex-col p-0 active:not-aria-[haspopup]:scale-100"
          >
            <span className="flex w-full overflow-hidden border">{card.preview}</span>
            {String.capitalize(card.value)}
          </RadioCard>
        ))}
      </RadioGroup>
    </div>
  )
}

const themeCards = previews("Theme", AppearancePreferences.theme.values, (theme) => <ThemePreview theme={theme} />)
const layoutCards = previews("Interface layout", AppearancePreferences.layout.values, (layout) => (
  <LayoutPreview tabs={layout === "tabs"} />
))

function ThemePicker() {
  const theme = Theme.useTheme()
  return themeCards(theme.preference, theme.choose)
}

function LayoutSetting() {
  return layoutCards(...Preference.useSetting(AppearancePreferences.layout))
}

const sizeIcons = [IconLetterSmall, IconLetterMedium, IconLetterLarge, IconLetterLarger]
const icons = <T extends object>(items: readonly T[], icon?: ChoiceOption<string>["icon"]) =>
  items.map((item, index) => ({ ...item, icon: icon ?? sizeIcons[index] }))

const section = (title: string, ...rows: ReturnType<typeof setting>[]) => ({
  preferences: rows.map((item) => item.preference),
  content: (
    <Rows key={title} title={title}>
      {rows.map((item) => item.row)}
    </Rows>
  ),
})

const levels = TimelineDetail.presets.toReversed()

const categoryLabels: Partial<Record<TimelineDetail.Category, string>> = { edit: "Edits", tools: "Other tools" }

const columns = [
  { label: "Group", key: "placement", on: "grouped", off: "separate" },
  { label: "Collapse", key: "details", on: "collapsed", off: "expanded" },
] as const
type Column = (typeof columns)[number]
const cells = (render: (column: Column) => ReactNode) =>
  columns.map((column) => (
    <span key={column.key} className="flex w-16 shrink-0 items-center justify-center">
      {render(column)}
    </span>
  ))

function TimelineDetailSetting() {
  const [value, change] = Preference.useSetting(ChatPreferences.timelineDetail)
  const restore = useRef<Partial<Record<TimelineDetail.Category, TimelineDetail.Placement>>>({})
  const prefix = useId()
  const preset = TimelineDetail.preset(value)
  const level = preset ?? { label: "Custom", description: "Uses the advanced settings below." }
  const row = (key: TimelineDetail.Category) => {
    const id = `${prefix}-${key}`
    const label = categoryLabels[key] ?? String.capitalize(key)
    const current: { placement: TimelineDetail.Placement; details?: TimelineDetail.Expansion } = value[key]
    const update = (next: TimelineDetail.Detail[TimelineDetail.Category]) => change({ ...value, [key]: next })
    const hidden = current.placement === "hidden"
    const toggle = (column: Column) => {
      if (current[column.key] === undefined) return null
      return hidden ? (
        <span aria-hidden className="h-px w-4 rounded-full bg-muted-foreground/40" />
      ) : (
        <Switch
          size="sm"
          aria-label={`${column.label} ${label}`}
          checked={current[column.key] === column.on}
          onCheckedChange={(checked) => update({ ...current, [column.key]: checked ? column.on : column.off })}
        />
      )
    }
    return (
      <div key={key} className="flex min-h-10 items-center py-1.5 text-sm">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          <Tip label={hidden ? "Show" : "Hide"}>
            <IconButton
              id={id}
              icon={hidden ? IconEyeOff : IconEye}
              className="-ml-1.5 text-muted-foreground"
              aria-label={`Show ${label}`}
              aria-pressed={!hidden}
              onClick={() => {
                if (!hidden) restore.current[key] = current.placement
                update({ ...current, placement: hidden ? (restore.current[key] ?? "grouped") : "hidden" })
              }}
            />
          </Tip>
          <label
            htmlFor={id}
            className={cn(
              "min-w-0 truncate transition-colors duration-150 ease-out",
              hidden && "text-muted-foreground",
            )}
          >
            {label}
          </label>
        </div>
        {cells(toggle)}
      </div>
    )
  }
  return (
    <StackedRow
      title="Timeline detail"
      aside={
        <p
          aria-live="polite"
          data-slot="timeline-detail-level"
          className="min-w-0 ui-text-mini ui-leading-compact ui-weight-normal text-(--ui-description)"
        >
          <span className="ui-weight-medium ui-ink-secondary">{level.label}:</span> {level.description}
        </p>
      }
    >
      <div className="px-2">
        <Slider
          aria-label="Timeline detail"
          thumbAlignment="center"
          marks
          className="**:data-[slot=slider-mark]:ring-card"
          min={0}
          max={levels.length - 1}
          value={levels.findIndex((item) => item.id === (preset?.id ?? "compact"))}
          getAriaValueText={() => level.label}
          onValueChange={(next) => {
            const chosen = levels[typeof next === "number" ? next : -1]
            if (chosen) change(chosen.value)
          }}
        />
      </div>
      <Collapsible defaultOpen={!preset} className="group/advanced flex flex-col">
        <div className="flex items-center justify-between gap-3">
          <CollapsibleTrigger
            render={<Button variant="ghost" size="sm" className="group/trigger -ml-2 text-sm text-foreground" />}
          >
            Advanced
            <IconChevronRight
              data-icon="inline-end"
              className="text-muted-foreground transition-transform duration-150 ease-out group-aria-expanded/trigger:rotate-90 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <div
            aria-hidden
            className="flex text-xs text-muted-foreground opacity-0 transition-opacity duration-150 ease-out group-data-open/advanced:opacity-100"
          >
            {cells((column) => column.label)}
          </div>
        </div>
        <CollapsibleContent>
          <fieldset className="mt-2 flex min-w-0 flex-col divide-y border-t">
            <legend className="sr-only">Placement and details for each kind of activity</legend>
            {TimelineDetail.categories.map(row)}
          </fieldset>
        </CollapsibleContent>
      </Collapsible>
    </StackedRow>
  )
}

function Notifications() {
  const { platform } = RouterContext.useRouterContext()
  const [notifications, save] = Preference.useSetting(ChatPreferences.notifications)
  const [permission, setPermission] = useState(() => platform.notificationPermission?.())
  const blocked = permission === "denied"
  const silent = ChatPreferences.notificationRows.every(([key]) => key === "sound" || !notifications[key])
  const change = async (key: keyof typeof notifications, { enabled }: { enabled: boolean }) => {
    if (enabled && key !== "sound") {
      const granted = await platform.requestNotifications?.()
      setPermission(platform.notificationPermission?.())
      if (granted === false) return
    }
    save({ ...ChatPreferences.notifications.read(platform.storage), [key]: enabled })
  }
  return (
    <Section title="Notifications">
      {blocked ? (
        <p className="text-xs text-muted-foreground">
          Your browser blocks notifications from Ren. Allow them in its site settings.
        </p>
      ) : null}
      <Rows>
        {ChatPreferences.notificationRows.map(([key, row]) => (
          <ToggleRow
            key={key}
            title={row.title}
            description={row.description}
            checked={notifications[key]}
            disabled={blocked || (key === "sound" && silent)}
            onCheckedChange={(enabled) => void change(key, { enabled })}
          />
        ))}
      </Rows>
    </Section>
  )
}

function TimeSetting() {
  const [value, change] = Preference.useSetting(TimeZone.chosen)
  return (
    <Row title="Timezone" description="New schedules start in this timezone.">
      <TimeZonePicker automatic value={value ?? ""} className="gap-2" onChange={(next) => change(next || null)} />
    </Row>
  )
}

const sections = [
  section(
    "Appearance",
    setting(AppearancePreferences.theme, <ThemePicker />),
    setting(AppearancePreferences.layout, <LayoutSetting />),
    choice(
      "New chat background",
      AppearancePreferences.newChatBackground,
      AppearancePreferences.newChatBackground.values.map((value) => ({
        value,
        label: value === "artwork" ? "Eagle" : "Default",
        icon: () => <span aria-hidden data-background-swatch={value} />,
      })),
    ),
  ),
  section(
    "Typography",
    choice("Interface font", AppearancePreferences.uiFont, icons(AppearancePreferences.uiFonts, IconLetter)),
    choice("Interface size", AppearancePreferences.uiSize, icons(AppearancePreferences.uiSizes)),
    choice("Code font", AppearancePreferences.codeFont, icons(AppearancePreferences.codeFonts, IconCode)),
    choice("Code size", AppearancePreferences.codeSize, icons(AppearancePreferences.codeSizes)),
  ),
  section(
    "Timeline",
    setting(ChatPreferences.timelineDetail, <TimelineDetailSetting />),
    choice("Ren’s steps", ChatPreferences.steps, stepPlaces, "How the chat shows the steps Ren took."),
    setting(
      ChatPreferences.foldMessages,
      <SwitchRow title="Fold long messages" preference={ChatPreferences.foldMessages} />,
    ),
    choice("Timeline width", ChatPreferences.timelineWidth, timelineWidths),
    choice(
      "Background activity",
      ChatPreferences.backgroundActivity,
      backgroundActivities,
      "Running subagents and shells, above the composer.",
    ),
  ),
  section("Chats", choice("Messages sent while Ren works", ChatPreferences.followUp, deliveries)),
  { preferences: [ChatPreferences.notifications], content: <Notifications key="notifications" /> },
  section("Time", setting(TimeZone.chosen, <TimeSetting />)),
]
const resettable = sections.flatMap((item) => item.preferences)

export function PreferencesPage() {
  const { api, auth, queryClient } = RouterContext.useRouterContext()
  const { user, organization } = useMe()
  const { allDefault, reset } = Preference.useReset(resettable)
  const updateUser = async (patch: { name: string } | { image: string | null }) => {
    const result = await auth.updateUser(patch)
    if (result.error)
      throw new Error(result.error.message ?? `Failed to change your ${"image" in patch ? "photo" : "name"}`)
    // ast-grep-ignore: no-manual-invalidation -- Better Auth changes the user
    await queryClient.invalidateQueries({ queryKey: api.me.get.queryKey() })
  }
  const navigate = useNavigate()
  const signOut = useSignOut()
  const deletion = RouterContext.useAction((api) => api.me.requestDeletion)
  const actions = [
    {
      section: "Organization",
      title: organization.name,
      label: "Leave organization",
      confirmation: {
        title: `Leave ${organization.name}?`,
        description:
          "You lose access to its spaces and chats. Your private space is archived and your personal credentials here are deleted.",
        action: "Leave",
      },
      onConfirm: async () => {
        const result = await auth.organization.leave({ organizationId: organization.id })
        if (result.error !== null) {
          toast.error("Couldn’t leave the organization", { description: result.error.message ?? undefined })
          return
        }
        toast.success(`You left ${organization.name}`)
        resetSession(queryClient)
        await navigate({ to: "/" })
      },
    },
    {
      section: "Account",
      title: "Delete account",
      label: "Delete my account",
      description: "Ren deletes your account and its data within 7 days.",
      confirmation: {
        title: "Delete your account?",
        description:
          "You’ll be signed out everywhere and can’t sign in again. Ren deletes your account and its data within 7 days, and emails you when it’s done.",
        action: "Delete account",
        working: "Deleting…",
      },
      onConfirm: async () => {
        await deletion.mutateAsync(undefined, { onError: reportFailure("Couldn’t delete your account") })
        toast.success("We’ve received your request", {
          description: "Your account will be deleted, and we’ll email you again when it’s done.",
        })
        await signOut()
      },
    },
  ]
  const restore = () => {
    const action = { label: "Undo", onClick: reset() }
    toast.success("Preferences reset to defaults", { duration: Infinity, action })
  }
  const button = actionButton("Reset to defaults", restore, { variant: "outline", disabled: allDefault })
  return (
    <Page {...settingsPages.preferences} actions={button}>
      <Rows>
        <Row title="Photo">
          <ResourceIconPicker
            label="Your photo"
            className="rounded-full"
            value={user.image}
            onChange={(image) => updateUser({ image })}
          >
            <PersonAvatar name={user.name || user.email} image={user.image} size={9} />
          </ResourceIconPicker>
        </Row>
        <NameRow
          value={user.name}
          onCommit={(name) => updateUser({ name }).catch(reportFailure("Couldn’t change your name"))}
        />
        <Row title="Email" description="Contact support to change.">
          <span className="text-sm text-muted-foreground">{user.email}</span>
        </Row>
      </Rows>
      {sections.map((item) => item.content)}
      <Rows title="Security">
        <Row title="Password">
          <PasswordDialog />
        </Row>
      </Rows>
      {actions.map(({ section, title, description, label, ...decision }) => (
        <Rows key={section} title={section}>
          <Row title={title} description={description}>
            <ConfirmButton variant="outline" size="sm" data-tone="danger" {...decision}>
              {label}
            </ConfirmButton>
          </Row>
        </Rows>
      ))}
    </Page>
  )
}
