import { NavigationMenu } from "@base-ui/react/navigation-menu"
import { IconMenu2, IconX } from "@tabler/icons-react"
import { type RefObject, useRef, useState } from "react"
import { demoHref, DISCORD_URL, GITHUB_URL, OPEN_APP_URL, signupHref } from "../../lib/links.js"
import { cn } from "../../lib/utils.js"
import { ArrowUpRightIcon, ChevronRightIcon } from "../ui/icons.js"

interface Entry {
  label: string
  href?: string
  external?: boolean
  columns?: { heading: string; links: Entry[] }[]
}

const entries = (useCases: Entry[]): Entry[] => [
  {
    label: "Product",
    columns: [
      {
        heading: "Apps",
        links: [
          { label: "Web app", href: signupHref("navbar-product") },
          { label: "iOS app", href: "mailto:support@renai.build?subject=Ren%20for%20iOS" },
          { label: "Android app", href: "mailto:support@renai.build?subject=Ren%20for%20Android" },
        ],
      },
      {
        heading: "Developers",
        links: [
          { label: "CLI", href: "/docs/developers/cli/" },
          { label: "MCP", href: "/docs/ren-mcp/" },
        ],
      },
    ],
  },
  {
    label: "Resources",
    columns: [
      {
        heading: "Use cases",
        links: useCases,
      },
      {
        heading: "Learn",
        links: [
          { label: "Docs", href: "/docs/" },
          { label: "Quickstart", href: "/docs/quickstart/" },
          { label: "Developer docs", href: "/docs/developers/" },
          { label: "Case studies" },
        ],
      },
      {
        heading: "Community",
        links: [
          { label: "Changelog", href: `${GITHUB_URL}/releases`, external: true },
          { label: "Discord", href: DISCORD_URL, external: true },
          { label: "GitHub", href: GITHUB_URL, external: true },
        ],
      },
    ],
  },
  { label: "Docs", href: "/docs/" },
  { label: "Pricing", href: "/pricing/" },
]

const ICON_SWAP = "col-start-1 row-start-1 size-5 transition-[opacity,scale,filter] duration-200 ease-(--l-ease-out)"
const FADE =
  "transition-opacity duration-200 ease-(--l-ease-out) data-ending-style:opacity-0 data-starting-style:opacity-0"

function Anchor(props: { entry: Entry; path: string; className?: string; onClick?: () => void }) {
  if (!props.entry.href)
    return <span className={cn("block", props.className, "text-l-muted")}>{props.entry.label}</span>
  return (
    <a
      href={props.entry.href}
      target={props.entry.external ? "_blank" : undefined}
      rel={props.entry.external ? "noopener noreferrer" : undefined}
      aria-current={props.path.startsWith(props.entry.href) ? "page" : undefined}
      className={cn(
        "flex items-center gap-1 transition-colors-quick hover:text-l-fg",
        props.path.startsWith(props.entry.href) ? "text-l-fg" : "text-l-muted",
        props.className,
      )}
      onClick={props.onClick}
    >
      {props.entry.label}
      {props.entry.external ? <ArrowUpRightIcon /> : null}
    </a>
  )
}

function Menu(props: { entry: Entry; onNavigate: () => void }) {
  return (
    <NavigationMenu.Item value={props.entry.label}>
      <NavigationMenu.Trigger className="flex items-center gap-1 text-l-muted transition-colors-quick hover:text-l-fg data-popup-open:text-l-fg">
        {props.entry.label}
        <NavigationMenu.Icon className="rotate-90 transition-[rotate] duration-200 ease-(--l-ease-out) data-popup-open:-rotate-90">
          <ChevronRightIcon />
        </NavigationMenu.Icon>
      </NavigationMenu.Trigger>
      <NavigationMenu.Content className={cn("w-(--anchor-width)", FADE)}>
        <div className="l-wrap grid grid-cols-4 gap-8 pt-6 pb-10">
          {props.entry.columns?.map((column) => (
            <div key={column.heading} className="flex flex-col gap-3 l-body">
              <p className="l-small text-l-muted">{column.heading}</p>
              {column.links.map((link) => (
                <Anchor
                  key={link.label}
                  entry={link}
                  path=""
                  className="text-l-fg hover:text-l-muted"
                  onClick={props.onNavigate}
                />
              ))}
            </div>
          ))}
        </div>
      </NavigationMenu.Content>
    </NavigationMenu.Item>
  )
}

function DesktopNav(props: {
  nav: Entry[]
  path: string
  anchor: RefObject<HTMLElement | null>
  panel: string | null
  onPanelChange: (panel: string | null) => void
}) {
  return (
    <NavigationMenu.Root
      className="absolute left-1/2 hidden -translate-x-1/2 lg:block"
      value={props.panel}
      onValueChange={props.onPanelChange}
    >
      <NavigationMenu.List className="flex items-center gap-6 l-small">
        {props.nav.map((entry) =>
          entry.columns ? (
            <Menu key={entry.label} entry={entry} onNavigate={() => props.onPanelChange(null)} />
          ) : (
            <NavigationMenu.Item key={entry.label}>
              <Anchor entry={entry} path={props.path} />
            </NavigationMenu.Item>
          ),
        )}
      </NavigationMenu.List>
      <NavigationMenu.Portal>
        <NavigationMenu.Backdrop
          className={cn("fixed inset-0 z-[calc(var(--layer-header)-1)] bg-l-bg/50 backdrop-blur-md", FADE)}
        />
        <NavigationMenu.Positioner
          anchor={props.anchor}
          positionMethod="fixed"
          side="bottom"
          align="start"
          collisionPadding={0}
          className="z-(--layer-header)"
        >
          <NavigationMenu.Popup
            className={cn(
              "h-(--popup-height) w-(--popup-width) overflow-hidden border-b border-l-line bg-l-bg l-root transition-[opacity,height]",
              FADE,
            )}
          >
            <NavigationMenu.Viewport />
          </NavigationMenu.Popup>
        </NavigationMenu.Positioner>
      </NavigationMenu.Portal>
    </NavigationMenu.Root>
  )
}

function MobileNav(props: { nav: Entry[]; path: string; onNavigate: () => void }) {
  return (
    <nav className="max-h-[calc(100dvh-var(--header-height))] overflow-y-auto overscroll-contain border-t border-l-line transition-[opacity,translate] duration-200 ease-(--l-ease-out) lg:hidden starting:-translate-y-1 starting:opacity-0">
      <div className="l-wrap flex flex-col pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] l-body">
        {props.nav.map((entry) =>
          entry.columns ? (
            <details key={entry.label} className="group">
              <summary className="flex cursor-pointer list-none items-center justify-between py-2.5 text-l-muted [&::-webkit-details-marker]:hidden">
                {entry.label}
                <span className="rotate-90 transition-[rotate] duration-200 ease-(--l-ease-out) group-open:-rotate-90">
                  <ChevronRightIcon />
                </span>
              </summary>
              {entry.columns
                .flatMap((column) => column.links)
                .map((link) => (
                  <Anchor
                    key={link.label}
                    entry={link}
                    path=""
                    className="py-2 pl-4 l-small"
                    onClick={props.onNavigate}
                  />
                ))}
            </details>
          ) : (
            <Anchor key={entry.label} entry={entry} path={props.path} className="py-2.5" onClick={props.onNavigate} />
          ),
        )}
        <a href={demoHref("navbar-mobile")} className="py-2.5 text-l-fg">
          Book a demo
        </a>
        <a href={OPEN_APP_URL} className="py-2.5 text-l-fg">
          Log in
        </a>
      </div>
    </nav>
  )
}

export function Navbar(props: { path: string; useCases: { label: string; href: string }[] }) {
  const nav = entries(props.useCases)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [panel, setPanel] = useState<string | null>(null)
  const header = useRef<HTMLElement>(null)

  return (
    <header
      ref={header}
      className={cn("sticky top-0 z-(--layer-header) l-root", isMenuOpen || panel ? "bg-l-bg" : null)}
    >
      <div aria-hidden className="l-header-fade" />
      <div className="relative l-wrap flex h-(--header-height) items-center justify-between">
        <a href="/" className="flex shrink-0 items-center gap-2.5 text-l-fg">
          <img src="/ren_logo_dark.svg" alt="" width={24} height={24} className="size-6" />
          <span className="text-xl leading-none font-semibold tracking-[-0.02em]">Ren</span>
        </a>

        <DesktopNav nav={nav} path={props.path} anchor={header} panel={panel} onPanelChange={setPanel} />

        <div className="hidden items-center gap-3 lg:flex">
          <a href={OPEN_APP_URL} className="mr-3 l-label text-l-fg transition-opacity hover:opacity-80">
            Log in
          </a>
          <a href={demoHref("navbar")} className="l-btn l-btn-soft max-xl:hidden">
            Book a demo
          </a>
          <a href={signupHref("navbar")} className="l-btn l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
        </div>

        <div className="flex items-center gap-2 lg:hidden">
          <a href={signupHref("navbar-mobile")} className="l-btn l-btn-solid">
            Get started
            <ChevronRightIcon />
          </a>
          <button
            type="button"
            className="grid size-9 place-items-center text-l-muted transition-colors-quick hover:text-l-fg"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle menu"
            aria-expanded={isMenuOpen}
          >
            <IconMenu2 className={cn(ICON_SWAP, isMenuOpen ? "scale-50 opacity-0 blur-[2px]" : null)} />
            <IconX className={cn(ICON_SWAP, isMenuOpen ? null : "scale-50 opacity-0 blur-[2px]")} />
          </button>
        </div>
      </div>

      {isMenuOpen ? <MobileNav nav={nav} path={props.path} onNavigate={() => setIsMenuOpen(false)} /> : null}
    </header>
  )
}
