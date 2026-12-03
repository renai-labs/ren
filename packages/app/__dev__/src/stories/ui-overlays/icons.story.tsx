import { useState, type ReactNode } from "react"
import * as glyphs from "../../../../src/icons/heroicons.js"
import * as brands from "../../../../src/icons/brands.js"
import * as preferences from "../../../../src/icons/preferences.js"
import { IconRen, Logomark } from "../../../../src/icons/logomark.js"
import { control, story, type Ctx } from "../../kit/story.js"

const glyphNames = [
  "IconAbacus",
  "IconActivity",
  "IconAdjustmentsHorizontal",
  "IconAgent",
  "IconAlertCircle",
  "IconAlertOctagon",
  "IconAlertTriangle",
  "IconAlertTriangleFilled",
  "IconAlien",
  "IconAmbulance",
  "IconAnchor",
  "IconAntennaBars5",
  "IconApple",
  "IconApps",
  "IconArchive",
  "IconArmchair",
  "IconArrowBackUp",
  "IconArrowDown",
  "IconArrowLeft",
  "IconArrowRight",
  "IconArrowUp",
  "IconArrowUpLeft",
  "IconArrowUpRight",
  "IconArrowsDiagonal",
  "IconArrowsDiagonalMinimize2",
  "IconArrowsExchange",
  "IconArrowsMinimize",
  "IconArrowsVertical",
  "IconAt",
  "IconAtom",
  "IconAward",
  "IconBallBasketball",
  "IconBallFootball",
  "IconBallTennis",
  "IconBan",
  "IconBandage",
  "IconBarbell",
  "IconBeach",
  "IconBed",
  "IconBeer",
  "IconBell",
  "IconBellRinging",
  "IconBike",
  "IconBolt",
  "IconBone",
  "IconBook",
  "IconBookmark",
  "IconBox",
  "IconBrain",
  "IconBrandGithubFilled",
  "IconBrandSlack",
  "IconBriefcase",
  "IconBrowser",
  "IconBrush",
  "IconBug",
  "IconBuilding",
  "IconBuildingBank",
  "IconBuildingCastle",
  "IconBuildingFactory2",
  "IconBuildingSkyscraper",
  "IconBuildingStore",
  "IconBulb",
  "IconBurger",
  "IconButterfly",
  "IconCactus",
  "IconCake",
  "IconCalculator",
  "IconCalendar",
  "IconCalendarDue",
  "IconCalendarEvent",
  "IconCalendarMonth",
  "IconCalendarWeek",
  "IconCamera",
  "IconCar",
  "IconCards",
  "IconCaretDownFilled",
  "IconCarrot",
  "IconCash",
  "IconCat",
  "IconCertificate",
  "IconChartBar",
  "IconChartLine",
  "IconChartPie",
  "IconCheck",
  "IconChecklist",
  "IconChefHat",
  "IconCherry",
  "IconChess",
  "IconChessKing",
  "IconChevronDown",
  "IconChevronLeft",
  "IconChevronRight",
  "IconChevronUp",
  "IconCircle",
  "IconCircleCheck",
  "IconCircleDashed",
  "IconCircleDot",
  "IconCirclePlus",
  "IconCircleX",
  "IconClipboardText",
  "IconClock",
  "IconCloud",
  "IconCloudRain",
  "IconCode",
  "IconCoffee",
  "IconCoin",
  "IconCompass",
  "IconCone",
  "IconConfetti",
  "IconCookie",
  "IconCopy",
  "IconCornerUpRight",
  "IconCpu",
  "IconCreditCard",
  "IconCrown",
  "IconCube",
  "IconCup",
  "IconCylinder",
  "IconDatabase",
  "IconDental",
  "IconDeviceDesktop",
  "IconDeviceFloppyFilled",
  "IconDeviceMobile",
  "IconDeviceWatch",
  "IconDiamond",
  "IconDice",
  "IconDice5",
  "IconDna",
  "IconDog",
  "IconDots",
  "IconDownload",
  "IconDroplet",
  "IconEdit",
  "IconEggFried",
  "IconExternalLink",
  "IconEye",
  "IconEyeOff",
  "IconEyeglass",
  "IconFile",
  "IconFileCode",
  "IconFileDiff",
  "IconFilePencil",
  "IconFileSearch",
  "IconFileSpreadsheet",
  "IconFileText",
  "IconFileTypePdf",
  "IconFileZip",
  "IconFiles",
  "IconFilter2",
  "IconFiretruck",
  "IconFirstAidKit",
  "IconFish",
  "IconFlag",
  "IconFlagCheck",
  "IconFlame",
  "IconFlask",
  "IconFlower",
  "IconFold",
  "IconFolder",
  "IconFridge",
  "IconGhost",
  "IconGhostFilled",
  "IconGift",
  "IconGitBranch",
  "IconGitMerge",
  "IconGitPullRequest",
  "IconGitPullRequestClosed",
  "IconGitPullRequestDraft",
  "IconGlassFull",
  "IconGlobe",
  "IconHandFinger",
  "IconHandStop",
  "IconHanger",
  "IconHash",
  "IconHeart",
  "IconHelpCircle",
  "IconHexagon",
  "IconHistory",
  "IconHome",
  "IconHourglassFilled",
  "IconIceCream",
  "IconInbox",
  "IconInfoCircle",
  "IconKey",
  "IconLamp",
  "IconLanguage",
  "IconLayoutBoard",
  "IconLayoutColumns",
  "IconLayoutDashboard",
  "IconLayoutGrid",
  "IconLayoutGridAdd",
  "IconLayoutGridFilled",
  "IconLayoutKanban",
  "IconLayoutKanbanFilled",
  "IconLayoutListFilled",
  "IconLayoutRows",
  "IconLayoutSidebar",
  "IconLayoutSidebarRight",
  "IconLeaf",
  "IconLifebuoy",
  "IconLineDashed",
  "IconLink",
  "IconLinkOff",
  "IconList",
  "IconListCheck",
  "IconListDetails",
  "IconListSearch",
  "IconLoader2",
  "IconLock",
  "IconLockFilled",
  "IconLogin2",
  "IconLogout",
  "IconMail",
  "IconMailExclamation",
  "IconMailForward",
  "IconMap",
  "IconMapPin",
  "IconMarkdown",
  "IconMasksTheater",
  "IconMaximize",
  "IconMedal",
  "IconMessage",
  "IconMessageChatbot",
  "IconMessageCircle",
  "IconMessageReport",
  "IconMessages",
  "IconMessagesFilled",
  "IconMicrophone",
  "IconMicroscope",
  "IconMinimize",
  "IconMinus",
  "IconMoodHappy",
  "IconMoon",
  "IconMountain",
  "IconMug",
  "IconMushroom",
  "IconMusic",
  "IconNews",
  "IconNotebook",
  "IconOctagon",
  "IconPalette",
  "IconPaperclip",
  "IconPaw",
  "IconPencil",
  "IconPentagon",
  "IconPhoto",
  "IconPhotoOff",
  "IconPhotoUp",
  "IconPigMoney",
  "IconPill",
  "IconPin",
  "IconPinnedOff",
  "IconPizza",
  "IconPlane",
  "IconPlanet",
  "IconPlayerPause",
  "IconPlayerPlay",
  "IconPlayerStopFilled",
  "IconPlug",
  "IconPlugOff",
  "IconPlus",
  "IconPokerChip",
  "IconPremiumRights",
  "IconProgress",
  "IconPrompt",
  "IconPuzzle",
  "IconPyramid",
  "IconQuote",
  "IconRainbow",
  "IconRefresh",
  "IconRepeat",
  "IconRestore",
  "IconRobot",
  "IconRocket",
  "IconRosetteDiscountCheck",
  "IconRosetteDiscountCheckFilled",
  "IconRoute",
  "IconRuler",
  "IconRuler2",
  "IconSailboat",
  "IconSalad",
  "IconSatellite",
  "IconSchool",
  "IconScissors",
  "IconSearch",
  "IconSelector",
  "IconSend",
  "IconServer",
  "IconSettings",
  "IconShare",
  "IconShield",
  "IconShieldLock",
  "IconShieldQuestion",
  "IconShip",
  "IconShirt",
  "IconSnowflake",
  "IconSparkles",
  "IconSquare",
  "IconStack2",
  "IconStar",
  "IconStethoscope",
  "IconSubtask",
  "IconSun",
  "IconTag",
  "IconTarget",
  "IconTelescope",
  "IconTerminal2",
  "IconTestPipe",
  "IconTextWrap",
  "IconThumbDown",
  "IconThumbUp",
  "IconTicket",
  "IconTimeline",
  "IconTool",
  "IconToolsKitchen2",
  "IconTornado",
  "IconTrain",
  "IconTrash",
  "IconTree",
  "IconTriangle",
  "IconTrophy",
  "IconUfo",
  "IconUmbrella",
  "IconUpload",
  "IconUser",
  "IconUserCircle",
  "IconUserMinus",
  "IconUserPlus",
  "IconUserShield",
  "IconUsers",
  "IconVaccine",
  "IconVideo",
  "IconVirus",
  "IconWallet",
  "IconWand",
  "IconWebhook",
  "IconWheelchair",
  "IconWifiOff",
  "IconWind",
  "IconWorld",
  "IconWorldSearch",
  "IconWorldWww",
  "IconX",
] as const
const size = control.select("Size (px)", ["12", "16", "20", "24", "32", "64"], "20")
const section = "Foundations"
const tone = control.select("Color", ["foreground", "muted", "accent"])
const colors = { foreground: "text-foreground", muted: "text-muted-foreground", accent: "text-primary" }
type IconEntry = { name: string; group: string; draw: (ctx: Ctx) => ReactNode }
const catalog: IconEntry[] = [
  ...glyphNames.map((name) => ({
    name,
    group: "Application",
    draw: (ctx: Ctx) => {
      const Icon = glyphs[name]
      return (
        <Icon
          size={ctx.number("size")}
          stroke={ctx.number("stroke")}
          {...(ctx.on("heavy") ? { "data-weight": "heavy" as const } : {})}
        />
      )
    },
  })),
  ...Object.entries(brands).map(([name, Mark]) => ({
    name,
    group: "Brands",
    draw: (ctx: Ctx) => <Mark width={ctx.number("size")} height={ctx.number("size")} />,
  })),
  ...Object.entries(preferences).map(([name, Icon]) => ({
    name,
    group: "Preferences",
    draw: () => <Icon className="size-full" />,
  })),
  { name: "Logomark", group: "Ren", draw: (ctx) => <Logomark outline={ctx.on("outline")} className="size-full" /> },
  { name: "IconRen", group: "Ren", draw: () => <IconRen className="size-full" /> },
]
const groups = ["Application", "Brands", "Preferences", "Ren"]
const labelOf = (name: string) => name.replace(/^Icon/, "").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
function Gallery({ ctx }: { ctx: Ctx }) {
  const [query, setQuery] = useState("")
  const [picked, setPicked] = useState<string>()
  const selected = catalog.find((icon) => icon.name === picked)
  const wanted = query.trim().toLowerCase()
  const matches = catalog.filter(
    (icon) =>
      (ctx.is("group", "All") || ctx.is("group", icon.group)) &&
      (icon.name + " " + labelOf(icon.name)).toLowerCase().includes(wanted),
  )
  const glyph = (icon: IconEntry) => (
    <span
      className={"inline-flex shrink-0 items-center justify-center " + colors[ctx.get<keyof typeof colors>("tone")]}
      style={{ width: ctx.number("size"), height: ctx.number("size") }}
    >
      {icon.draw(ctx)}
    </span>
  )
  return (
    <section aria-label="Icon library" className="flex h-full min-h-0 flex-col bg-background text-foreground">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b px-5 py-3">
        <h2 className="text-base font-semibold">{selected ? selected.name : "Icons"}</h2>
        {selected ? (
          <button
            type="button"
            className="rounded-md px-2 py-1 text-sm hover:bg-muted"
            onClick={() => setPicked(undefined)}
          >
            All icons
          </button>
        ) : (
          <input
            type="search"
            aria-label="Search icons"
            placeholder="Search icons"
            className="w-52 max-w-full rounded-md border bg-transparent px-3 py-1.5 text-sm"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        )}
      </header>
      {selected ? (
        <div className="grid flex-1 place-items-center">{glyph(selected)}</div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto overscroll-contain px-5 py-4">
          {groups.map((group) => {
            const icons = matches.filter((icon) => icon.group === group)
            return icons.length ? (
              <section key={group} aria-label={group} className="mb-6">
                <h3 className="mb-2 text-sm font-medium">
                  {group} <span className="text-muted-foreground">{icons.length}</span>
                </h3>
                <div className="grid gap-1" style={{ gridTemplateColumns: "repeat(auto-fill,minmax(6rem,1fr))" }}>
                  {icons.map((icon) => (
                    <button
                      key={icon.name}
                      title={icon.name}
                      aria-label={icon.name}
                      type="button"
                      onClick={() => setPicked(icon.name)}
                      className="flex min-w-0 flex-col items-center justify-center gap-2 rounded-md px-1 py-3 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {glyph(icon)}
                      <span className="w-full truncate text-center text-xs text-muted-foreground">
                        {labelOf(icon.name)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null
          })}
          {matches.length === 0 ? <p className="text-sm text-muted-foreground">No matching icons.</p> : null}
        </div>
      )}
    </section>
  )
}
export default story({
  title: "Icons",
  section,
  description: "Browse all app icons in one frame. Search by name or select an icon to see it on its own.",
  source: [
    "packages/app/src/icons/heroicons.tsx",
    "packages/app/src/icons/brands.tsx",
    "packages/app/src/icons/preferences.tsx",
    "packages/app/src/icons/logomark.tsx",
  ],
  width: 960,
  height: 640,
  controls: {
    group: control.select("Icon group", ["All", ...groups]),
    size,
    tone,
    stroke: control.number("Stroke", 2, { min: 1, max: 4 }),
    heavy: control.boolean("Heavy weight"),
    outline: control.boolean("Outline Ren logomark"),
  },
  render: (ctx) => <Gallery key={ctx.get("group")} ctx={ctx} />,
})
