import { NavigationMenu } from "@base-ui/react/navigation-menu"
import { IconMenu2, IconX } from "@tabler/icons-react"
import { type RefObject, useEffect, useRef, useState } from "react"
import {
  CHANGELOG_URL,
  demoHref,
  DEVELOPER_DOCS_URL,
  DISCORD_URL,
  DOCS_URL,
  GITHUB_URL,
  OPEN_APP_URL,
  signupHref,
  supportHref,
} from "../../lib/links.js"
import { cn } from "../../lib/utils.js"
import { ChevronRightIcon } from "../ui/icons.js"
import { SiteLink, type SiteLinkItem } from "./site-link.js"

interface Group {
  label: string
  columns: { heading: string; links: SiteLinkItem[] }[]
}

const entries = (useCases: SiteLinkItem[]): (Group | SiteLinkItem)[] => [
  {
    label: "Product",
    columns: [
      {
        heading: "Apps",
        links: [
          { label: "Web app", href: signupHref("navbar-product") },
          { label: "iOS app", href: supportHref("Ren for iOS") },
          { label: "Android app", href: supportHref("Ren for Android") },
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
          { label: "Docs", href: DOCS_URL },
          { label: "Quickstart", href: "/docs/quickstart/" },
          { label: "Templates", href: "/templates/" },
          { label: "Blog", href: "/blog/" },
          { label: "Developer docs", href: DEVELOPER_DOCS_URL },
        ],
      },
      {
        heading: "Community",
        links: [
          { label: "Changelog", href: CHANGELOG_URL, external: true },
          { label: "Discord", href: DISCORD_URL, external: true },
          { label: "GitHub", href: GITHUB_URL, external: true },
        ],
      },
    ],
  },
  { label: "Docs", href: DOCS_URL },
  { label: "Pricing", href: "/pricing/" },
]

const LINK = "flex items-center gap-1 text-l-muted transition-colors-quick hover:text-l-fg"
const ICON_SWAP = "col-start-1 row-start-1 size-5 transition-[opacity,scale,filter] duration-200 ease-(--l-ease-out)"
const FADE =
  "transition-opacity duration-200 ease-(--l-ease-out) data-ending-style:opacity-0 data-starting-style:opacity-0"

function Menu(props: { group: Group }) {
  return (
    <NavigationMenu.Item value={props.group.label}>
      <NavigationMenu.Trigger className={cn(LINK, "data-popup-open:text-l-fg")}>
        {props.group.label}
        <NavigationMenu.Icon className="rotate-90 transition-[rotate] duration-200 ease-(--l-ease-out) data-popup-open:-rotate-90">
          <ChevronRightIcon />
        </NavigationMenu.Icon>
      </NavigationMenu.Trigger>
      <NavigationMenu.Content className={cn("w-(--anchor-width)", FADE)}>
        <div className="l-wrap grid grid-cols-4 gap-8 pt-6 pb-10">
          {props.group.columns.map((column) => (
            <div key={column.heading} className="flex flex-col gap-3 l-body">
              <p className="l-small text-l-muted">{column.heading}</p>
              {column.links.map((link) => (
                <NavigationMenu.Link
                  key={link.label}
                  closeOnClick
                  render={
                    <SiteLink
                      link={link}
                      className="flex items-center gap-1 text-l-fg transition-colors-quick hover:text-l-muted"
                    />
                  }
                />
              ))}
            </div>
          ))}
        </div>
      </NavigationMenu.Content>
    </NavigationMenu.Item>
  )
}

function DesktopNav(props: { nav: (Group | SiteLinkItem)[]; path: string; anchor: RefObject<HTMLElement | null> }) {
  return (
    <NavigationMenu.Root className="absolute left-1/2 hidden -translate-x-1/2 lg:block">
      <NavigationMenu.List className="flex items-center gap-6 l-small">
        {props.nav.map((entry) =>
          "columns" in entry ? (
            <Menu key={entry.label} group={entry} />
          ) : (
            <NavigationMenu.Item key={entry.label}>
              <NavigationMenu.Link
                active={props.path.startsWith(entry.href)}
                render={<SiteLink link={entry} className={cn(LINK, "data-active:text-l-fg")} />}
              />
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

function MobileNav(props: { nav: (Group | SiteLinkItem)[]; path: string; onNavigate: () => void }) {
  return (
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- closes the menu when a link inside is followed; links fire click on Enter too
    <nav
      className="max-h-[calc(100dvh-var(--header-height))] overflow-y-auto overscroll-contain border-t border-l-line transition-[opacity,translate] duration-200 ease-(--l-ease-out) lg:hidden starting:-translate-y-1 starting:opacity-0"
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("a")) props.onNavigate()
      }}
    >
      <div className="l-wrap flex flex-col pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] l-body">
        {props.nav.map((entry) =>
          "columns" in entry ? (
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
                  <SiteLink key={link.label} link={link} className={cn(LINK, "py-2 pl-4 l-small")} />
                ))}
            </details>
          ) : (
            <SiteLink
              key={entry.label}
              link={entry}
              aria-current={props.path.startsWith(entry.href) ? "page" : undefined}
              className={cn(LINK, "py-2.5 aria-[current=page]:text-l-fg")}
            />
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

export function Navbar(props: { path: string; useCases: SiteLinkItem[] }) {
  const nav = entries(props.useCases)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const header = useRef<HTMLElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!isMenuOpen) return
    const desktop = matchMedia("(min-width: 64rem)")
    const close = () => setIsMenuOpen(false)
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      close()
      toggle.current?.focus()
    }
    addEventListener("keydown", onKey)
    desktop.addEventListener("change", close)
    return () => {
      removeEventListener("keydown", onKey)
      desktop.removeEventListener("change", close)
    }
  }, [isMenuOpen])

  return (
    <header
      ref={header}
      className={cn(
        "sticky top-0 z-(--layer-header) l-root has-data-popup-open:bg-l-bg",
        isMenuOpen ? "bg-l-bg" : null,
      )}
    >
      <div aria-hidden className="l-header-fade" />
      <div className="relative l-wrap flex h-(--header-height) items-center justify-between">
        <a href="/" className="flex shrink-0 items-center gap-2.5 text-l-fg">
          <img src="/ren_logo_dark.svg" alt="" width={24} height={24} className="size-6" />
          <span className="text-xl leading-none font-semibold tracking-[-0.02em]">Ren</span>
        </a>

        <DesktopNav nav={nav} path={props.path} anchor={header} />

        <div className="hidden items-center gap-3 lg:flex">
          <a href={OPEN_APP_URL} className="mr-3 l-label text-l-fg transition-opacity hover:opacity-80">
            Log in
          </a>
          <a href={demoHref("navbar")} className="l-btn-soft l-btn max-xl:hidden">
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
            ref={toggle}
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
