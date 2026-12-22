import { IconAdjustmentsHorizontal, IconColumns3, IconList } from "@tabler/icons-react"
import { Button, IconButton } from "@ren/ui/button"
import { PopoverPanel } from "@ren/ui/popover"
import { OptionSelect } from "../../components/option-select.js"
import { Picker } from "../../components/picker.js"
import { Switch } from "@ren/ui/switch"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { TaskView } from "./task-view.js"
import { initial } from "../../lib/format.js"

const listProperties = [...TaskView.display.fallback.properties, "created", "updated", "links"]

export function DisplayOptions(props: {
  value: TaskView.Display
  inSpace?: boolean | undefined
  onChange: (value: TaskView.Display) => void
}) {
  const properties = new Set(props.value.properties)
  const hideSpace = props.inSpace || props.value.groupBy === "space"
  const set = (patch: Partial<TaskView.Display>) => props.onChange({ ...props.value, ...patch })
  const choice = (key: "groupBy" | "orderBy" | "direction", title: string, options: Record<string, string>) => (
    <div className="flex min-h-8 items-center justify-between gap-2">
      <span className="text-muted-foreground">{title}</span>
      <OptionSelect
        items={Object.entries(options).map(([value, label]) => ({ value, label }))}
        value={props.value[key]}
        onValueChange={(value) => set({ [key]: value })}
        size="sm"
        aria-label={title}
        className="w-28"
      />
    </div>
  )
  return (
    <PopoverPanel
      trigger={
        <IconButton
          icon={IconAdjustmentsHorizontal}
          size="icon"
          className="text-muted-foreground"
          aria-label="Display options"
        />
      }
      align="end"
      data-display-options=""
      className="w-80 max-w-(--available-width) gap-0 overflow-y-auto overscroll-contain p-0"
    >
      <Tabs value={props.value.layout} onValueChange={(layout: string) => set({ layout })} className="px-3 pt-4 pb-1.5">
        <TabsList aria-label="Task layout">
          <TabsTrigger value="list">
            <IconList />
            List
          </TabsTrigger>
          <TabsTrigger value="board">
            <IconColumns3 />
            Board
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <div className="flex flex-col gap-0.5 px-4 py-2">
        {choice("groupBy", "Group by", {
          ...(!props.inSpace && { space: "Space" }),
          status: "Status",
          agent: "Agent",
          label: "Label",
        })}
        {choice("orderBy", "Order by", { created: "Created", priority: "Priority", due: "Due date" })}
        {choice("direction", "Direction", { asc: "Ascending", desc: "Descending" })}
      </div>
      {/* oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the label wraps a Base UI Switch, which renders a button */}
      <label className="flex min-h-10 items-center justify-between gap-2 px-4 pb-3 text-muted-foreground">
        Show empty groups
        <Switch checked={props.value.showEmpty} onCheckedChange={(showEmpty) => set({ showEmpty })} />
      </label>
      <div className="flex flex-col gap-2.5 border-t p-4">
        <span className="font-medium">{props.value.layout === "list" ? "List options" : "Board options"}</span>
        <span className="text-muted-foreground">Display properties</span>
        <div className="flex flex-wrap gap-1.5">
          {listProperties
            .filter((value) => value !== "space" || !hideSpace)
            .map((value) => {
              const shown = properties.has(value)
              return (
                <Button
                  key={value}
                  variant="outline"
                  size="sm"
                  aria-pressed={shown}
                  className="h-6 px-2.5"
                  onClick={() => set({ properties: [...Picker.toggleKey(properties, value)] })}
                >
                  {value === "due" ? "Due date" : `${initial(value)}${value.slice(1)}`}
                </Button>
              )
            })}
        </div>
      </div>
    </PopoverPanel>
  )
}
