import * as Heroicons from "../../../../src/icons/heroicons.js"
import { GitHubMark, GitMark, GoogleMark, LinearMark, NotionMark, SlackMark } from "../../../../src/icons/brands.js"
import { IconRen, Logomark } from "../../../../src/icons/logomark.js"
import {
  IconActivityCenter,
  IconActivityLeft,
  IconActivityRight,
  IconLetter,
  IconLetterLarge,
  IconLetterLarger,
  IconLetterMedium,
  IconLetterSmall,
  IconWidthComfortable,
  IconWidthWide,
} from "../../../../src/icons/preferences.js"
import type { ReactNode } from "react"
import { control, story } from "../../kit/story.js"

const names = [
  "IconLayoutGridAdd",
  "IconPrompt",
  "IconAgent",
  "IconActivity",
  "IconAdjustmentsHorizontal",
  "IconAlertCircle",
  "IconAlertOctagon",
  "IconAlertTriangle",
  "IconAntennaBars5",
  "IconApps",
  "IconArchive",
  "IconArrowBackUp",
  "IconArrowDown",
  "IconArrowLeft",
  "IconArrowRight",
  "IconArrowsDiagonal",
  "IconArrowsDiagonalMinimize2",
  "IconArrowsExchange",
  "IconArrowsMinimize",
  "IconArrowUp",
  "IconArrowUpLeft",
  "IconArrowUpRight",
  "IconAt",
  "IconAtom",
  "IconBan",
  "IconBook",
  "IconBrain",
  "IconMessagesFilled",
  "IconBrowser",
  "IconBuilding",
  "IconBuildingFactory2",
  "IconBulb",
  "IconCalendar",
  "IconCalendarDue",
  "IconCalendarEvent",
  "IconCalendarMonth",
  "IconCalendarWeek",
  "IconChartBar",
  "IconChartLine",
  "IconChartPie",
  "IconCheck",
  "IconChecklist",
  "IconChevronDown",
  "IconChevronLeft",
  "IconChevronRight",
  "IconChevronUp",
  "IconCircleCheck",
  "IconCirclePlus",
  "IconCircleX",
  "IconClipboardText",
  "IconClock",
  "IconCode",
  "IconCopy",
  "IconCornerUpRight",
  "IconCpu",
  "IconCreditCard",
  "IconCube",
  "IconDatabase",
  "IconDeviceDesktop",
  "IconDots",
  "IconDownload",
  "IconEdit",
  "IconExternalLink",
  "IconEye",
  "IconEyeOff",
  "IconFile",
  "IconFileCode",
  "IconFileDiff",
  "IconFilePencil",
  "IconFiles",
  "IconFileSearch",
  "IconFileSpreadsheet",
  "IconFileText",
  "IconFileTypePdf",
  "IconFileZip",
  "IconFilter2",
  "IconFolder",
  "IconGhost",
  "IconHandFinger",
  "IconHandStop",
  "IconHash",
  "IconHelpCircle",
  "IconHistory",
  "IconInbox",
  "IconInfoCircle",
  "IconKey",
  "IconLanguage",
  "IconLayoutDashboard",
  "IconLayoutGrid",
  "IconLayoutGridFilled",
  "IconLayoutKanban",
  "IconLifebuoy",
  "IconLink",
  "IconLinkOff",
  "IconList",
  "IconListCheck",
  "IconListSearch",
  "IconLock",
  "IconLogin2",
  "IconLogout",
  "IconMail",
  "IconMailExclamation",
  "IconMailForward",
  "IconMap",
  "IconMaximize",
  "IconMessage",
  "IconMessageChatbot",
  "IconMessageCircle",
  "IconMessageReport",
  "IconMicrophone",
  "IconMinimize",
  "IconMinus",
  "IconMusic",
  "IconNews",
  "IconPalette",
  "IconPaperclip",
  "IconPencil",
  "IconPhoto",
  "IconPhotoOff",
  "IconPhotoUp",
  "IconPin",
  "IconPinnedOff",
  "IconPlayerPause",
  "IconPlayerPlay",
  "IconPlayerStopFilled",
  "IconPlug",
  "IconPlugOff",
  "IconPlus",
  "IconProgress",
  "IconRefresh",
  "IconRepeat",
  "IconRestore",
  "IconRosetteDiscountCheck",
  "IconRosetteDiscountCheckFilled",
  "IconRoute",
  "IconSearch",
  "IconSelector",
  "IconServer",
  "IconSettings",
  "IconShield",
  "IconShieldLock",
  "IconShieldQuestion",
  "IconSparkles",
  "IconStack2",
  "IconSubtask",
  "IconSun",
  "IconTag",
  "IconTerminal2",
  "IconTestPipe",
  "IconTicket",
  "IconTimeline",
  "IconTool",
  "IconTrash",
  "IconUpload",
  "IconUser",
  "IconUserCircle",
  "IconUserMinus",
  "IconUserPlus",
  "IconUsers",
  "IconUserShield",
  "IconVideo",
  "IconWebhook",
  "IconWifiOff",
  "IconWorld",
  "IconWorldSearch",
  "IconWorldWww",
  "IconMessages",
] as const

const sizes = ["16", "20", "24"] as const

function Tile(props: { label: string; children: ReactNode; box?: number }) {
  return (
    <figure className="flex flex-col items-center gap-2 rounded-md p-2 text-center" style={{ width: 112 }}>
      <div
        className="flex items-center justify-center text-foreground"
        style={{ width: props.box ?? 32, height: props.box ?? 32 }}
      >
        {props.children}
      </div>
      <figcaption className="w-full truncate text-xs text-muted-foreground" title={props.label}>
        {props.label}
      </figcaption>
    </figure>
  )
}

export default story({
  title: "Icon set",
  section: "Foundations",
  description:
    "Every icon the app draws through @tabler/icons-react, which vite.config.ts aliases to icons/heroicons.tsx: filled Heroicons under Tabler's names in light mode, their outline twins in dark mode (the theme switch swaps them), Tabler for the rest. This grid shows each name heroicons.tsx defines.",
  source: ["packages/app/src/icons/heroicons.tsx"],
  dropped:
    "Data, Account and Quantity (a fixed set). Tabler icons the file re-exports untouched are not listed: they are Tabler's own.",
  width: 960,
  controls: {
    size: control.select("Size (px)", sizes, "20"),
    weight: control.select(
      "Weight",
      [
        { value: "normal", label: "Normal" },
        { value: "heavy", label: "Heavy (data-weight, light mode only: Plus and Search)" },
        { value: "stroke", label: "stroke={3} (light mode thickens filled icons)" },
      ],
      "normal",
    ),
    filter: control.text("Name contains", "", { help: "Empty: every icon." }),
  },
  presets: [
    { label: "16px, the menu and row size", values: { size: "16" } },
    { label: "Chevrons and arrows", values: { filter: "Arrow" } },
  ],
  render: (ctx) => {
    const size = Number(ctx.get("size"))
    const filter = ctx.text("filter").toLowerCase()
    const shown = names.filter((name) => name.toLowerCase().includes(filter))
    return (
      <div className="flex flex-wrap gap-1 p-4">
        {shown.length === 0 ? <p className="text-sm text-muted-foreground">No icon matches.</p> : null}
        {shown.map((name) => {
          const Icon = Heroicons[name]
          return (
            <Tile key={name} label={name.replace(/^Icon/u, "")}>
              <Icon
                size={size}
                {...(ctx.is("weight", "heavy") ? { "data-weight": "heavy" as const } : {})}
                {...(ctx.is("weight", "stroke") ? { stroke: 3 } : {})}
              />
            </Tile>
          )
        })}
      </div>
    )
  },
})

const brands = [
  { label: "GitHub", Mark: GitHubMark },
  { label: "Slack", Mark: SlackMark },
  { label: "Google", Mark: GoogleMark },
  { label: "Git", Mark: GitMark },
  { label: "Linear", Mark: LinearMark },
  { label: "Notion", Mark: NotionMark },
] as const

export const Brands = story({
  title: "Brand marks",
  section: "Foundations",
  description:
    "The marks of the services Ren connects to (icons/brands.tsx): GitHubMark, SlackMark and GoogleMark keep their own colours from @ren/util/brand-marks; GitMark, LinearMark and NotionMark take the text colour.",
  source: ["packages/app/src/icons/brands.tsx"],
  dropped: "Data, Account and Quantity (six fixed marks).",
  controls: {
    size: control.select("Size (px)", sizes, "20"),
    tone: control.select("Text colour", ["foreground", "muted"], "foreground"),
  },
  render: (ctx) => (
    <div className="flex flex-wrap gap-1 p-4">
      {brands.map((brand) => (
        <Tile key={brand.label} label={brand.label}>
          <brand.Mark
            width={Number(ctx.get("size"))}
            height={Number(ctx.get("size"))}
            className={ctx.is("tone", "muted") ? "text-muted-foreground" : undefined}
          />
        </Tile>
      ))}
    </div>
  ),
})

const preferences = [
  { label: "Width comfortable", Icon: IconWidthComfortable },
  { label: "Width wide", Icon: IconWidthWide },
  { label: "Activity left", Icon: IconActivityLeft },
  { label: "Activity center", Icon: IconActivityCenter },
  { label: "Activity right", Icon: IconActivityRight },
  { label: "Letter", Icon: IconLetter },
  { label: "Letter small", Icon: IconLetterSmall },
  { label: "Letter medium", Icon: IconLetterMedium },
  { label: "Letter large", Icon: IconLetterLarge },
  { label: "Letter larger", Icon: IconLetterLarger },
] as const

export const Preferences = story({
  title: "Preference icons",
  section: "Foundations",
  description:
    "The filled glyphs the Preferences menus draw for timeline width, activity position and text size (icons/preferences.tsx), which no icon set has.",
  source: ["packages/app/src/icons/preferences.tsx"],
  dropped: "Data, Account and Quantity (ten fixed glyphs).",
  controls: {
    size: control.select("Size (px)", sizes, "20"),
  },
  render: (ctx) => (
    <div className="flex flex-wrap gap-1 p-4">
      {preferences.map((item) => (
        <Tile key={item.label} label={item.label} box={Number(ctx.get("size"))}>
          <item.Icon className="size-full" />
        </Tile>
      ))}
    </div>
  ),
})

export const Mark = story({
  title: "Ren logomark",
  section: "Foundations",
  description:
    "Ren's mark (icons/logomark.tsx): Logomark, filled or outlined, on the auth pages, the boot screen and the empty chat; IconRen, the 24px filled mark used where an icon goes.",
  source: ["packages/app/src/icons/logomark.tsx"],
  dropped: "Data, Account and Quantity (one mark).",
  controls: {
    outline: control.boolean("Outline (Logomark outline)", false),
    size: control.select("Size (px)", ["20", "32", "64"], "64"),
  },
  render: (ctx) => (
    <div className="flex items-center gap-6 p-6 text-foreground">
      <Tile label="Logomark" box={Number(ctx.get("size"))}>
        <Logomark className="size-full" outline={ctx.on("outline")} />
      </Tile>
      <Tile label="IconRen" box={Number(ctx.get("size"))}>
        <IconRen className="size-full" />
      </Tile>
    </div>
  ),
})
