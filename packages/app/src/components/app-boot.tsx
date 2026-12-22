import { LogomarkShape } from "@ren/util/logomark-shape"
import { useLocation } from "@tanstack/react-router"
import { Preference } from "../lib/preference.js"
import { SidebarPreferences } from "../lib/sidebar-preferences.js"

const outsideShell =
  /^\/(?:login|signup|forgot-password|reset-password|verify-email|consent|invites|join|organizations)(?:\/|$)/u

const loadingMark = (
  <svg viewBox={LogomarkShape.viewBox} fill="none" aria-hidden="true" className="h-9 w-auto text-foreground/10">
    {LogomarkShape.paths.map((d) => (
      <path key={d} d={d} fill="currentColor" />
    ))}
    <path d={LogomarkShape.paths[2]} fill="currentColor" className="animate-logo-progress text-muted-foreground" />
  </svg>
)

function ShellBoot() {
  const open = Preference.usePreference(SidebarPreferences.open)
  const width = Preference.usePreference(SidebarPreferences.width)
  return (
    <output
      aria-label="Loading Ren…"
      data-slot="app-boot"
      data-sidebar-state={open ? "expanded" : "collapsed"}
      ref={(node) => node?.style.setProperty("--boot-sidebar", width === null ? null : `${width}px`)}
      className="flex min-h-svh bg-(--ui-page)"
    >
      <span
        aria-hidden
        className="hidden w-(--boot-sidebar,var(--ui-sidebar)) flex-none in-data-[sidebar-state=collapsed]:w-(--sidebar-inset-collapsed) md:block"
      />
      <span className="flex min-h-svh flex-1 items-center justify-center bg-(--ui-panel) md:my-(--ui-gutter) md:mr-(--ui-gutter) md:h-[calc(100svh-2*var(--ui-gutter))] md:min-h-0 md:rounded-(--ui-r-panel) md:border md:border-(--ui-line)">
        {loadingMark}
      </span>
    </output>
  )
}

export function AppBoot() {
  const standalone = useLocation({ select: (location) => outsideShell.test(location.pathname) })
  if (!standalone) return <ShellBoot />
  return (
    <output aria-label="Loading Ren…" className="flex min-h-svh items-center justify-center bg-background">
      {loadingMark}
    </output>
  )
}
