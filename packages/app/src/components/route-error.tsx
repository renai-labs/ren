import { Link, useLocation, useRouter, type ErrorComponentProps } from "@tanstack/react-router"
import {
  IconAlertTriangleFilled,
  IconArrowLeft,
  IconCopy,
  IconHourglassFilled,
  IconLockFilled,
  IconRefresh,
  IconSearch,
  IconWifiOff,
} from "@tabler/icons-react"
import { ClientError } from "@ren/client"
import { Button, buttonVariants } from "@ren/ui/button"
import { useCopy } from "../lib/use-copy.js"
import { errorStatus } from "../lib/errors.js"
import { automations, preferences, spaces, tasks } from "../lib/page-layout.js"

const home = { thing: "page", to: "/", label: "Go home" } as const
const backTo = <To extends string>(page: { to: To; label: string }, thing: string, prefix = `${page.to}/`) => ({
  prefix,
  thing,
  to: page.to,
  label: `Go to ${page.label.toLowerCase()}`,
})
const places = [
  backTo(tasks, "task"),
  backTo(spaces, "space"),
  backTo(automations, "automation", automations.to),
  backTo(preferences, "page", "/settings"),
  { prefix: "/sessions/", thing: "chat", to: "/", label: "Start a new chat" },
] as const

const kinds = {
  403: {
    badge: <IconLockFilled className="text-chart-3" />,
    title: (thing: string) => `You don’t have access to this ${thing}`,
    description: (thing: string) =>
      `Ask someone who can open this ${thing} to add you, or check that you’re in the right organization.`,
  },
  404: {
    badge: <IconSearch className="text-link" />,
    title: (thing: string) => (thing === "page" ? "Page not found" : `This ${thing} doesn’t exist`),
    description: () => "It may have been deleted or moved, or the link is wrong.",
  },
  offline: {
    badge: <IconWifiOff className="text-chart-4" />,
    title: () => "You’re offline",
    description: () => "Ren can’t reach the server. Check your connection, then try again.",
  },
  429: {
    badge: <IconHourglassFilled className="text-link" />,
    title: () => "Slow down a moment",
    description: () => "Ren got too many requests at once. Wait a few seconds, then try again.",
  },
  500: {
    badge: <IconAlertTriangleFilled className="text-chart-4" />,
    title: () => "This page didn’t load",
    description: () =>
      "Ren hit a problem loading this page. Try again, and if it keeps happening, send us the details.",
  },
}

type Failure = { kind: 403 | 404 } | ({ kind: "offline" | 429 | 500; status: number } & ErrorComponentProps)

function ErrorState(props: Failure) {
  const router = useRouter()
  const copy = useCopy("Couldn’t copy the details")
  const place = useLocation({
    select: (location) => places.find((item) => location.pathname.startsWith(item.prefix)) ?? home,
  })
  const kind = kinds[props.kind]
  const server = props.kind === 500 ? props : undefined
  const details = (failure: { error: unknown; status: number }) =>
    [
      `Status: ${failure.status}`,
      `Page: ${router.state.location.href}`,
      `Error: ${failure.error instanceof Error ? `${failure.error.name}: ${failure.error.message}` : String(failure.error)}`,
      `Time: ${new Date().toISOString()}`,
    ].join("\n")
  const retry = () => {
    if ("reset" in props) props.reset()
    void router.invalidate()
  }
  const actions =
    "reset" in props ? (
      <Button onClick={retry}>
        <IconRefresh data-icon="inline-start" />
        Try again
      </Button>
    ) : (
      <>
        <Button variant="ghost" onClick={() => router.history.back()}>
          <IconArrowLeft data-icon="inline-start" />
          Go back
        </Button>
        <Link to={place.to} className={buttonVariants()}>
          {place.label}
        </Link>
      </>
    )
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-6">
      <div className="flex max-w-sm animate-in flex-col items-center text-center duration-300 ease-out fade-in-0 slide-in-from-bottom-1 motion-reduce:slide-in-from-bottom-0">
        <div className="relative mt-4 mb-12">
          <div className="absolute inset-0 translate-x-3 -translate-y-2 rotate-6 rounded-xl border bg-muted/40" />
          <div className="relative flex h-28 w-44 overflow-hidden rounded-xl border bg-card shadow-sm">
            <div className="flex w-8 shrink-0 flex-col gap-1.5 border-r bg-muted/50 p-2">
              <span className="h-1 rounded-full bg-muted-foreground/25" />
              <span className="h-1 rounded-full bg-muted-foreground/15" />
              <span className="h-1 rounded-full bg-muted-foreground/15" />
            </div>
            <div className="flex flex-1 flex-col gap-2 p-2.5">
              <span className="h-1.5 w-12 rounded-full bg-muted-foreground/25" />
              <span className="flex flex-1 items-center justify-center rounded-md bg-muted text-3xl font-semibold tracking-tight text-muted-foreground/60 tabular-nums">
                {server?.status ?? (props.kind === "offline" ? null : props.kind)}
              </span>
            </div>
          </div>
          <span className="absolute -right-3 -bottom-3 flex size-10 items-center justify-center rounded-full border bg-background shadow-sm [&_svg]:size-5">
            {kind.badge}
          </span>
        </div>
        <h1 className="ui-heading font-medium">{kind.title(place.thing)}</h1>
        <p className="mt-1.5 text-sm text-balance text-muted-foreground">{kind.description(place.thing)}</p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
          {server ? (
            <Link to={home.to} className={buttonVariants({ variant: "ghost" })}>
              {home.label}
            </Link>
          ) : null}
          {actions}
        </div>
        {server ? (
          <Button
            disabled={!copy}
            variant="link"
            size="sm"
            className="mt-4 text-muted-foreground"
            onClick={() => copy?.(details(server), "Error details copied")}
          >
            <IconCopy data-icon="inline-start" />
            Copy error details
          </Button>
        ) : null}
      </div>
    </div>
  )
}

export function RouteNotFound() {
  return <ErrorState kind={404} />
}

export function RouteError(props: ErrorComponentProps) {
  const status = errorStatus(props.error)
  if (status === 404 || status === 403) return <ErrorState kind={status} />
  const offline = props.error instanceof ClientError && props.error.reason === "Transport"
  const server = status === 429 ? 429 : 500
  return <ErrorState {...props} kind={offline ? "offline" : server} status={status} />
}
