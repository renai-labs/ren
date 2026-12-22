import { Search } from "@ren/schema/search"
import { Suspense, use, useDeferredValue, useState, type ReactNode } from "react"
import { IconPhotoUp, IconTrash } from "@tabler/icons-react"
import { ResourceIcon } from "@ren/schema/resource-icon"
import { Button } from "@ren/ui/button"
import { DropZone } from "./drop-overlay.js"
import { PopoverPanel, PopoverTitle } from "@ren/ui/popover"
import { Spinner } from "@ren/ui/spinner"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { cn } from "cn"
import { errorMessage } from "../lib/errors.js"
import { ResourceIcons } from "../lib/resource-icons.js"
import { RouterContext } from "../lib/router-context.js"
import { ResourceAvatar } from "./resource-avatar.js"
import { actionButton, useSubmission } from "./action-form.js"
import { Picker } from "./picker.js"

const tabs = { tabler: "icons", emoji: "emoji", image: "upload" } as const

function useChoice<T extends string>(choices: ReadonlyArray<T>, initial: T) {
  const [value, setValue] = useState(initial)
  const choose = (next: unknown) => {
    const choice = choices.find((each) => each === next)
    if (choice) setValue(choice)
  }
  return [value, choose] as const
}

const emojiGroups: ReadonlySet<number> = new Set([0, 1, 3, 4, 5, 6, 7, 8])

const loadEmojis = () =>
  import("emojibase-data/en/compact.json").then((data) =>
    data.default
      .filter((entry) => entry.group !== undefined && emojiGroups.has(entry.group))
      .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0)),
  )
let emojis: ReturnType<typeof loadEmojis> | undefined
const emojiData = () => (emojis ??= loadEmojis())

type GridProps = {
  glyph?: { color: ResourceIcon.Color; value: string | null | undefined }
  disabled: boolean
  onPick: (icon: string) => void
}

function Grid(props: GridProps & { query: string }) {
  const glyph = props.glyph
  const search = useDeferredValue(glyph ? props.query : props.query.trim().toLowerCase())
  const shown = glyph
    ? ResourceIcons.glyphs.filter((item) => Search.matches(search, item.label, item.keywords))
    : use(emojiData()).filter(
        (emoji) => !search || emoji.label.includes(search) || emoji.tags?.some((tag) => tag.includes(search)),
      )
  const empty = shown.length ? null : (
    <p className="text-sm text-muted-foreground">
      {glyph ? `No icon matches “${props.query}”.` : `No emoji matches “${search}”.`}
    </p>
  )
  if (!glyph && empty) return empty
  return (
    <>
      <div
        className={cn(
          "grid max-h-56 overflow-y-auto overscroll-contain",
          glyph ? "grid-cols-7 gap-1 p-0.5" : "grid-cols-8 gap-0.5",
        )}
      >
        {shown.map((item) => {
          const emoji = "unicode" in item
          const icon = emoji
            ? ResourceIcon.emojiOf(item.unicode)
            : ResourceIcon.tablerOf(item.name, glyph?.color ?? "neutral")
          return (
            <Button
              key={emoji ? item.unicode : item.name}
              variant="ghost"
              size={glyph ? "icon" : "icon-sm"}
              aria-label={item.label}
              aria-pressed={glyph ? glyph.value === icon : undefined}
              className={glyph ? "aria-pressed:ring-2 aria-pressed:ring-ring" : "text-lg"}
              disabled={props.disabled}
              onClick={() => props.onPick(icon)}
            >
              {emoji ? item.unicode : <ResourceAvatar icon={icon} fallback={null} className="size-7 rounded-md" />}
            </Button>
          )
        })}
      </div>
      {empty}
    </>
  )
}

function IconSearchGrid(props: GridProps) {
  const [query, setQuery] = useState("")
  return (
    <div className="flex flex-col gap-2">
      <Picker.SearchField
        label={props.glyph ? "Search icons" : "Search emoji"}
        placeholder="rocket"
        value={query}
        onChange={setQuery}
      />
      <Suspense
        fallback={
          <div className="flex h-56 items-center justify-center">
            <Spinner />
          </div>
        }
      >
        <Grid {...props} query={query} />
      </Suspense>
    </div>
  )
}

export function ResourceIconPicker(props: {
  label: string
  value: string | null | undefined
  className?: string | undefined
  disabled?: boolean | undefined
  onChange: (value: string | null) => Promise<unknown>
  children: ReactNode
}) {
  const upload = RouterContext.useAction((api) => api.icon.upload)
  const [open, setOpen] = useState(false)
  const current = ResourceIcon.parse(props.value)
  const [color, setColor] = useChoice(ResourceIcon.colors, current?.type === "tabler" ? current.color : "neutral")
  const [tab, setTab] = useChoice(Object.values(tabs), tabs[current?.type ?? "tabler"])
  const commit = (value: string | null) => props.onChange(value).then(() => setOpen(false))
  const save = useSubmission(
    async (input: string | null | Promise<File | undefined>) => {
      const value = await input
      if (value === undefined) return
      if (value === null || typeof value === "string") return commit(value)
      if (!ResourceIcon.uploadTypes.includes(value.type)) return ResourceIcon.uploadUnreadable
      if (value.size > ResourceIcon.maximumUploadBytes) return ResourceIcon.uploadTooLarge
      return upload.mutateAsync({ payload: value }).then(
        (result) => commit(result.url),
        (cause: unknown) => errorMessage(cause, "The upload failed. Try again."),
      )
    },
    (cause) => errorMessage(cause, "Couldn’t save the picture. Try again."),
  )
  return (
    <PopoverPanel
      root={{ open, onOpenChange: setOpen }}
      trigger={
        <Button
          variant="ghost"
          className={cn("size-9 p-0 transition-transform duration-150 ease-out active:scale-95", props.className)}
          aria-label={`Change ${props.label.toLowerCase()}`}
        >
          {props.children}
        </Button>
      }
      disabled={props.disabled}
      align="end"
      className="w-80 gap-3 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <PopoverTitle className="leading-(--text-sm--line-height)">{props.label}</PopoverTitle>
        {props.value
          ? actionButton("Remove", () => save.onSubmit(null), {
              size: "sm",
              icon: IconTrash,
              disabled: save.pending,
              className: "text-muted-foreground",
            })
          : null}
      </div>
      <Tabs value={tab} onValueChange={setTab} className="gap-3">
        <TabsList className="w-full">
          <TabsTrigger value="icons">Icons</TabsTrigger>
          <TabsTrigger value="emoji">Emoji</TabsTrigger>
          <TabsTrigger value="upload">Upload</TabsTrigger>
        </TabsList>
        <TabsContent value="icons" className="flex flex-col gap-2">
          <ToggleGroup
            aria-label="Colour"
            spacing={1}
            value={[color]}
            onValueChange={(values) => setColor(values.at(0))}
          >
            {ResourceIcon.colors.map((each) => (
              <ToggleGroupItem
                key={each}
                value={each}
                aria-label={`${each.charAt(0).toUpperCase()}${each.slice(1)}`}
                className="size-7 min-w-0 rounded-full p-0 data-pressed:ring-2 data-pressed:ring-ring"
              >
                <span className={cn("size-5 rounded-full", ResourceIcons.tiles[each])} />
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <IconSearchGrid glyph={{ color, value: props.value }} disabled={save.pending} onPick={save.onSubmit} />
        </TabsContent>
        <TabsContent value="emoji">
          <IconSearchGrid disabled={save.pending} onPick={save.onSubmit} />
        </TabsContent>
        <TabsContent value="upload">
          <DropZone
            busy={save.pending}
            label="Choose image"
            icon={IconPhotoUp}
            hint="Drop an image here. PNG, JPEG or WebP, up to 512 KB."
            active="Drop to use this image"
            accept={ResourceIcon.uploadTypes.join(",")}
            onEntries={(entries) => save.onSubmit(entries.then((items) => items.at(0)?.files.at(0)?.file))}
          />
        </TabsContent>
      </Tabs>
      {save.error ? (
        <p role="alert" className="text-sm text-destructive">
          {save.error}
        </p>
      ) : null}
    </PopoverPanel>
  )
}
