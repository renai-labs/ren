/* oxlint-disable react/only-export-components, eslint/no-restricted-imports, react/forbid-component-props -- stands in for @tabler/icons-react (aliased in vite.config.ts): filled Heroicons under Tabler's names, Tabler for the rest; the one place that imports Heroicons and maps Tabler's color prop to style */
import { type ComponentType, type SVGProps } from "react"
/* oxlint-disable import/no-namespace -- the adapter uses static references to distinguish identical icon names in the two sets */
import * as Solid from "@heroicons/react/20/solid"
import * as Outline from "@heroicons/react/24/outline"
/* oxlint-enable import/no-namespace */
import { IconBrain, IconMessages } from "#tabler-icons"
export * from "#tabler-icons"

type Props = Omit<SVGProps<SVGSVGElement>, "stroke"> & {
  size?: number | string
  stroke?: number | string
  color?: string
  title?: string
}

const wrap = (Hero: ComponentType<SVGProps<SVGSVGElement>>, variant: "outline" | "solid" = "outline") => {
  function HeroIcon({ size = 20, stroke, color, className, ...rest }: Props) {
    const extra = (Number(stroke ?? 2) - 2) * 1.2
    return (
      <Hero
        width={size}
        height={size}
        className={["tabler-icon", className].filter(Boolean).join(" ")}
        style={color ? { color } : undefined}
        {...(variant === "outline"
          ? { "data-outline": "" }
          : extra > 0 && { stroke: "currentColor", strokeWidth: extra, strokeLinejoin: "round" as const })}
        {...rest}
      />
    )
  }
  return HeroIcon
}

const SquaresPlus = wrap(Outline.SquaresPlusIcon)

export function IconLayoutGridAdd({ className, ...rest }: Props) {
  return <SquaresPlus className={["-scale-y-100", className].filter(Boolean).join(" ")} {...rest} />
}

function PromptIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M3.5 5.5 8 10l-4.5 4.5M10.5 15h6" />
    </svg>
  )
}

export const IconPrompt = wrap(PromptIcon, "solid")

const hexNet = [
  [10, 3],
  [16.06, 6.5],
  [16.06, 13.5],
  [10, 17],
  [3.94, 13.5],
  [3.94, 6.5],
] as const

function HexNetIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden={props["aria-label"] ? undefined : true} {...props}>
      <path
        d={hexNet.map((point) => `M10 10L${point[0]} ${point[1]}`).join("")}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.2}
        strokeLinecap="round"
      />
      <circle cx={10} cy={10} r={2.6} />
      {hexNet.map((point) => (
        <circle key={point.join()} cx={point[0]} cy={point[1]} r={1.8} />
      ))}
    </svg>
  )
}

export const IconAgent = wrap(HexNetIcon, "solid")
export const IconActivity = wrap(Outline.ChartBarSquareIcon)
export const IconAdjustmentsHorizontal = wrap(Outline.AdjustmentsHorizontalIcon)
export const IconAlertCircle = wrap(Outline.ExclamationCircleIcon)
export const IconAlertOctagon = wrap(Outline.ExclamationCircleIcon)
export const IconAlertTriangle = wrap(Outline.ExclamationTriangleIcon)
export const IconApps = wrap(Outline.Squares2X2Icon)
export const IconArchive = wrap(Outline.ArchiveBoxIcon)
export const IconArrowBackUp = wrap(Solid.ArrowUturnLeftIcon, "solid")
export const IconArrowDown = wrap(Solid.ArrowDownIcon, "solid")
export const IconArrowLeft = wrap(Solid.ArrowLeftIcon, "solid")
export const IconArrowRight = wrap(Solid.ArrowRightIcon, "solid")
export const IconArrowsDiagonal = wrap(Solid.ArrowsPointingOutIcon, "solid")
export const IconArrowsDiagonalMinimize2 = wrap(Solid.ArrowsPointingInIcon, "solid")
export const IconArrowsExchange = wrap(Solid.ArrowsRightLeftIcon, "solid")
export const IconArrowUp = wrap(Solid.ArrowUpIcon, "solid")
export const IconArrowUpRight = wrap(Solid.ArrowUpRightIcon, "solid")
export const IconAt = wrap(Outline.AtSymbolIcon)
export const IconAtom = wrap(Outline.BeakerIcon)
export const IconBan = wrap(Outline.NoSymbolIcon)
export const IconBook = wrap(Outline.BookOpenIcon)
const outlined = (Outline: ComponentType<Props>) => (props: Props) => {
  return <Outline size={props.size ?? 20} stroke={1.5} data-outline="" {...props} />
}

const Brain = outlined(IconBrain)
export { Brain as IconBrain }
export const IconMessagesFilled = outlined(IconMessages)
export const IconBrowser = wrap(Outline.WindowIcon)
export const IconBuilding = wrap(Outline.BuildingOffice2Icon)
export const IconBuildingFactory2 = wrap(Outline.WrenchScrewdriverIcon)
export const IconBulb = wrap(Outline.LightBulbIcon)
export const IconCalendar = wrap(Outline.CalendarIcon)
export const IconCalendarDue = wrap(Outline.CalendarDaysIcon)
export const IconCalendarEvent = wrap(Outline.CalendarDateRangeIcon)
export const IconCalendarMonth = wrap(Outline.CalendarDaysIcon)
export const IconCalendarWeek = wrap(Outline.CalendarDaysIcon)
export const IconChartBar = wrap(Outline.ChartBarIcon)
export const IconChartLine = wrap(Outline.PresentationChartLineIcon)
export const IconChartPie = wrap(Outline.ChartPieIcon)
export const IconCheck = wrap(Solid.CheckIcon, "solid")
export const IconChevronDown = wrap(Solid.ChevronDownIcon, "solid")
export const IconChevronLeft = wrap(Solid.ChevronLeftIcon, "solid")
export const IconChevronRight = wrap(Solid.ChevronRightIcon, "solid")
export const IconChevronUp = wrap(Solid.ChevronUpIcon, "solid")
export const IconCircleCheck = wrap(Solid.CheckCircleIcon, "solid")
export const IconCirclePlus = wrap(Solid.PlusCircleIcon, "solid")
export const IconCircleX = wrap(Outline.XCircleIcon)
export const IconClock = wrap(Outline.ClockIcon)
export const IconCode = wrap(Outline.CodeBracketIcon)
export const IconCopy = wrap(Outline.DocumentDuplicateIcon)
export const IconCornerUpRight = wrap(Solid.ArrowTurnUpRightIcon, "solid")
export const IconCpu = wrap(Outline.CpuChipIcon)
export const IconCreditCard = wrap(Outline.CreditCardIcon)
export const IconCube = wrap(Outline.CubeIcon)
export const IconDatabase = wrap(Outline.CircleStackIcon)
export const IconDeviceDesktop = wrap(Outline.ComputerDesktopIcon)
export const IconDots = wrap(Solid.EllipsisHorizontalIcon, "solid")
export const IconDownload = wrap(Solid.ArrowDownTrayIcon, "solid")
export const IconEdit = wrap(Outline.PencilSquareIcon)
export const IconExternalLink = wrap(Solid.ArrowTopRightOnSquareIcon, "solid")
export const IconEye = wrap(Outline.EyeIcon)
export const IconEyeOff = wrap(Outline.EyeSlashIcon)
export const IconFile = wrap(Outline.DocumentIcon)
export const IconFileDiff = wrap(Outline.DocumentTextIcon)
export const IconFilePencil = wrap(Outline.DocumentTextIcon)
export const IconFiles = wrap(Outline.DocumentDuplicateIcon)
export const IconFileSearch = wrap(Outline.DocumentMagnifyingGlassIcon)
export const IconFileText = wrap(Outline.DocumentTextIcon)
export const IconFilter2 = wrap(Outline.FunnelIcon)
export const IconFolder = wrap(Outline.FolderIcon)
export const IconGhost = wrap(Outline.FaceSmileIcon)
export const IconHandFinger = wrap(Outline.CursorArrowRaysIcon)
export const IconHandStop = wrap(Outline.HandRaisedIcon)
export const IconHash = wrap(Outline.HashtagIcon)
export const IconHelpCircle = wrap(Outline.QuestionMarkCircleIcon)
export const IconHistory = wrap(Outline.ClockIcon)
export const IconInbox = wrap(Outline.InboxIcon)
export const IconInfoCircle = wrap(Outline.InformationCircleIcon)
export const IconKey = wrap(Outline.KeyIcon)
export const IconLanguage = wrap(Outline.LanguageIcon)
export const IconLayoutKanban = wrap(Outline.ViewColumnsIcon)
export const IconLifebuoy = wrap(Outline.LifebuoyIcon)
export const IconLink = wrap(Outline.LinkIcon)
export const IconLinkOff = wrap(Outline.LinkSlashIcon)
export const IconList = wrap(Outline.ListBulletIcon)
export const IconListCheck = wrap(Outline.ListBulletIcon)
export const IconLock = wrap(Outline.LockClosedIcon)
export const IconLogout = wrap(Solid.ArrowRightStartOnRectangleIcon, "solid")
export const IconMail = wrap(Outline.EnvelopeIcon)
export const IconMailExclamation = wrap(Outline.EnvelopeIcon)
export const IconMailForward = wrap(Outline.EnvelopeOpenIcon)
export const IconMap = wrap(Outline.MapIcon)
export const IconMaximize = wrap(Solid.ArrowsPointingOutIcon, "solid")
export const IconMessage = wrap(Outline.ChatBubbleLeftIcon)
export const IconMessageCircle = wrap(Outline.ChatBubbleOvalLeftIcon)
export const IconMessageReport = wrap(Outline.ChatBubbleLeftEllipsisIcon)
export const IconMicrophone = wrap(Outline.MicrophoneIcon)
export const IconMinimize = wrap(Solid.ArrowsPointingInIcon, "solid")
export const IconMinus = wrap(Solid.MinusIcon, "solid")
export const IconMusic = wrap(Outline.MusicalNoteIcon)
export const IconNews = wrap(Outline.NewspaperIcon)
export const IconPalette = wrap(Outline.SwatchIcon)
export const IconPaperclip = wrap(Outline.PaperClipIcon)
export const IconPencil = wrap(Outline.PencilIcon)
export const IconPhoto = wrap(Outline.PhotoIcon)
export const IconPhotoOff = wrap(Outline.PhotoIcon)
export const IconPhotoUp = wrap(Outline.PhotoIcon)
export const IconPlayerPause = wrap(Outline.PauseIcon)
export const IconPlayerPlay = wrap(Outline.PlayIcon)
export const IconPlayerStopFilled = wrap(Outline.StopIcon)
export const IconPlug = wrap(Outline.PowerIcon)
export const IconPlugOff = wrap(Outline.PowerIcon)
export const IconPlus = wrap(Solid.PlusIcon, "solid")
export const IconProgress = wrap(Solid.ArrowPathIcon, "solid")
export const IconRefresh = wrap(Solid.ArrowPathIcon, "solid")
export const IconRestore = wrap(Solid.ArrowUturnLeftIcon, "solid")
export const IconRosetteDiscountCheckFilled = wrap(Solid.CheckBadgeIcon, "solid")
export const IconRoute = wrap(Outline.MapIcon)
export const IconSearch = wrap(Outline.MagnifyingGlassIcon)
export const IconSelector = wrap(Solid.ChevronUpDownIcon, "solid")
export const IconServer = wrap(Outline.ServerIcon)
export const IconSettings = wrap(Outline.Cog6ToothIcon)
export const IconShield = wrap(Outline.ShieldCheckIcon)
export const IconShieldLock = wrap(Outline.ShieldCheckIcon)
export const IconShieldQuestion = wrap(Outline.ShieldExclamationIcon)
export const IconSparkles = wrap(Outline.SparklesIcon)
export const IconStack2 = wrap(Outline.RectangleStackIcon)
export const IconSubtask = wrap(Outline.QueueListIcon)
export const IconSun = wrap(Outline.SunIcon)
export const IconTag = wrap(Outline.TagIcon)
export const IconTerminal2 = wrap(Outline.CommandLineIcon)
export const IconTestPipe = wrap(Outline.BeakerIcon)
export const IconTicket = wrap(Outline.TicketIcon)
export const IconTimeline = wrap(Solid.Bars3BottomLeftIcon, "solid")
export const IconTool = wrap(Outline.WrenchIcon)
export const IconTrash = wrap(Outline.TrashIcon)
export const IconUpload = wrap(Solid.ArrowUpTrayIcon, "solid")
export const IconUser = wrap(Outline.UserIcon)
export const IconUserCircle = wrap(Outline.UserCircleIcon)
export const IconUserMinus = wrap(Outline.UserMinusIcon)
export const IconUserPlus = wrap(Outline.UserPlusIcon)
export const IconUsers = wrap(Outline.UsersIcon)
export const IconUserShield = wrap(Outline.ShieldCheckIcon)
export const IconVideo = wrap(Outline.VideoCameraIcon)
export const IconWebhook = wrap(Outline.BoltIcon)
export const IconWifiOff = wrap(Outline.SignalIcon)
export const IconWorld = wrap(Outline.GlobeAltIcon)
export const IconWorldSearch = wrap(Outline.GlobeAltIcon)
