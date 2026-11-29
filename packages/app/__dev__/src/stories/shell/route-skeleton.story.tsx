import {
  FactorySample,
  RouteSkeleton,
  SpaceSectionSkeleton,
  TasksSample,
  spaceSections,
} from "../../../../src/components/route-skeleton.js"
import { Page } from "../../../../src/components/page.js"
import { control, story } from "../../kit/story.js"
import { ids } from "./mock.js"

const space = `/spaces/${ids.engineering}`

const paths = [
  { value: "/", label: "New chat" },
  { value: `/sessions/${ids.chat}`, label: "A chat" },
  { value: "/tasks", label: "Tasks" },
  { value: "/tasks/tsk_01M8BCE9P8B2MGYB8YW39R1WY6", label: "A task" },
  { value: "/drive", label: "Drive" },
  { value: "/drive/artifacts", label: "Drive: artifacts" },
  { value: "/spaces", label: "Spaces" },
  { value: "/automations", label: "Automations" },
  { value: "/apps", label: "Apps" },
  { value: "/apps/app_01M8BC2C4YFB2BB4K3KT693CNG", label: "An app" },
  ...[
    "preferences",
    "general",
    "members",
    "permissions",
    "memory",
    "providers",
    "credentials",
    "channels",
    "usage",
    "billing",
  ].map((section) => ({ value: `/settings/${section}`, label: `Settings: ${section}` })),
  { value: "/settings/channels/slack", label: "Settings: Slack channel" },
  ...Object.keys(spaceSections).map((section) => ({
    value: section === "inbox" ? space : `${space}/${section}`,
    label: `Space: ${spaceSections[section]?.title ?? section}`,
  })),
  { value: `${space}/tasks/tsk_01M8BCE9P8B2MGYB8YW39R1WY6`, label: "Space: a task" },
]

export default story({
  title: "Route skeletons",
  section: "System pages",
  description:
    "The placeholder each page draws while its route loads (RouteSkeleton, the shell's Suspense fallback; SpaceSectionSkeleton inside a space's page), shaped like the page that is coming: the same title, pills, toolbar and a sample table, rows or list (TasksSample, FactorySample). It picks the shape from the path.",
  source: ["packages/app/src/components/route-skeleton.tsx"],
  dropped:
    "Data, Account, Content and Quantity: a skeleton is the loading state itself, with fixed placeholder content. Light mode draws the older shapes (switch the panel's theme to see them).",
  overlay: true,
  width: 1180,
  height: 820,
  at: (ctx) => ctx.get("path"),
  controls: {
    part: control.select(
      "Part",
      [
        { value: "route", label: "Whole route (RouteSkeleton)" },
        { value: "space-section", label: "Inside a space page (SpaceSectionSkeleton)", help: "Pick a Space path." },
        { value: "tasks", label: "Task list sample (TasksSample)" },
        { value: "factory", label: "Factory sample (FactorySample)" },
      ],
      "route",
    ),
    path: control.select("Path", paths, "/tasks"),
  },
  presets: [
    { label: "Space members", values: { path: `${space}/members` } },
    { label: "Settings general", values: { path: "/settings/general" } },
    { label: "Space section inside its page", values: { part: "space-section", path: `${space}/apps` } },
  ],
  render: (ctx) => (
    <div className="flex h-full min-h-0 flex-col">
      {ctx.is("part", "space-section") ? (
        <Page title="Engineering" width="full">
          <SpaceSectionSkeleton />
        </Page>
      ) : ctx.is("part", "tasks") ? (
        <TasksSample />
      ) : ctx.is("part", "factory") ? (
        <FactorySample />
      ) : (
        <RouteSkeleton />
      )}
    </div>
  ),
})
