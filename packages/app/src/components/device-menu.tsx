import type { SessionHandChoice, SessionHandOffer } from "@ren/client"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@ren/ui/dropdown-menu"
import { InputGroupButton } from "@ren/ui/input-group"
import { Loading } from "@ren/ui/loading"
import { IconBan, IconCheck, IconChevronDown, IconCpu, IconCube, IconDeviceDesktop } from "@tabler/icons-react"
import { RelativeTime } from "@ren/util/relative-time"
import { cn } from "cn"
import { Fragment, type ReactElement } from "react"
import { Offers } from "../lib/offers.js"

const icons = {
  colocated: IconCpu,
  remote: IconCube,
  standard: IconCube,
  device: IconDeviceDesktop,
  none: IconBan,
} as const satisfies Record<SessionHandChoice["placement"], typeof IconCube>

const details = {
  colocated: "Runs next to the agent",
  none: "Talk and use apps only",
} as const

const detailOf = (offer: SessionHandOffer) => {
  if (offer.sessionsPerMachine)
    return offer.sessionsPerMachine === 1 ? "One for each chat" : `Up to ${offer.sessionsPerMachine} chats share one`
  const placement = offer.hand.placement
  return placement === "colocated" || placement === "none" ? details[placement] : undefined
}

function Dot(props: { on: boolean }) {
  return <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", props.on ? "bg-chart-2" : "bg-chart-3")} />
}

function OfferGroup(props: {
  title?: string
  offers: ReadonlyArray<SessionHandOffer>
  current: SessionHandOffer | undefined
  onPick: (hand: SessionHandChoice) => void
}) {
  return (
    <DropdownMenuGroup>
      {props.title ? <DropdownMenuLabel>{props.title}</DropdownMenuLabel> : null}
      {props.offers.map((offer) => {
        const Icon = icons[offer.hand.placement]
        const detail = detailOf(offer)
        const isCurrent = offer === props.current
        return (
          <DropdownMenuItem
            key={Offers.keyOf(offer.hand)}
            onClick={() => props.onPick(offer.hand)}
            className="gap-3 py-1.5"
            aria-current={isCurrent || undefined}
          >
            <Icon />
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="truncate">{offer.name}</span>
              {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
            </span>
            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
              {offer.isDefault ? "Default" : null}
              {offer.ownerName}
              {offer.hand.placement === "device" ? (
                <>
                  <Dot on />
                  <span className="sr-only">Online</span>
                </>
              ) : null}
            </span>
            {isCurrent ? <IconCheck /> : null}
          </DropdownMenuItem>
        )
      })}
    </DropdownMenuGroup>
  )
}

function OfflineItems(props: { offers: ReadonlyArray<SessionHandOffer> }) {
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger className="gap-3 text-muted-foreground">
        <Dot on={false} />
        <span className="flex-1">Offline</span>
        <span className="text-xs tabular-nums">{props.offers.length}</span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="w-64">
        <DropdownMenuGroup>
          {props.offers.map((offer) => {
            const Icon = icons[offer.hand.placement]
            return (
              <DropdownMenuItem key={Offers.keyOf(offer.hand)} disabled className="gap-3">
                <Icon />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">{offer.name}</span>
                  <span className="text-xs">
                    {[
                      offer.ownerName,
                      offer.offlineSince
                        ? `Offline, last online ${RelativeTime.format(offer.offlineSince)}`
                        : "Offline",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
              </DropdownMenuItem>
            )
          })}
        </DropdownMenuGroup>
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}

function DeviceTrigger(props: { current: SessionHandOffer | undefined; disabled: boolean }) {
  const current = props.current
  const Icon = icons[current?.hand.placement ?? "none"]
  const isAway = current?.isOnline === false
  return (
    <DropdownMenuTrigger
      disabled={props.disabled}
      render={
        <InputGroupButton
          size="sm"
          aria-label={current ? `Device: ${current.name}${isAway ? ", offline" : ""}` : "Choose device"}
          className="max-w-48 min-w-0 font-normal text-muted-foreground data-popup-open:text-foreground"
        />
      }
    >
      <span className="relative">
        <Icon />
        {isAway ? (
          <span className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-chart-3 ring-2 ring-card" />
        ) : null}
      </span>
      <span className="truncate max-md:hidden">{current?.name ?? "Choose device"}</span>
      <IconChevronDown className="-mr-1 -ml-0.5 max-md:hidden" />
    </DropdownMenuTrigger>
  )
}

const groups = [
  { key: "cloud", title: "Ren cloud devices" },
  { key: "own", title: "Your devices" },
  { key: "shared", title: "Shared with you" },
] as const

// oxlint-disable-next-line ren/no-comments -- “No device” is only there when it is the default of the space. `trigger`: the button that opens the menu, in place of the one with the current device.
export function DeviceMenu(props: {
  offers: ReadonlyArray<SessionHandOffer>
  current: SessionHandOffer | undefined
  loading: boolean
  disabled: boolean
  trigger?: ReactElement
  onOpen: () => void
  onChange: (hand: SessionHandChoice) => void
}) {
  if (props.loading)
    return (
      <Loading label="Loading devices">
        <InputGroupButton size="sm" disabled>
          <IconCpu />
          <span className="max-md:hidden">Space device</span>
        </InputGroupButton>
      </Loading>
    )
  const current = props.current
  if (props.offers.length === 0) return null
  const online = props.offers.filter((offer) => offer.isOnline)
  const offline = props.offers.filter((offer) => !offer.isOnline)
  const shown = groups.flatMap((group) => {
    const offers = online.filter((offer) => offer.group === group.key)
    return offers.length > 0 ? [{ ...group, offers }] : []
  })
  const none = online.filter((offer) => offer.group === "none" && offer.isDefault)
  return (
    <DropdownMenu onOpenChange={(open) => (open ? props.onOpen() : undefined)}>
      {props.trigger ? (
        <DropdownMenuTrigger disabled={props.disabled} render={props.trigger} />
      ) : (
        <DeviceTrigger current={current} disabled={props.disabled} />
      )}
      <DropdownMenuContent side="top" align="end" className="w-76">
        {shown.map((group, index) => (
          <Fragment key={group.key}>
            {index > 0 ? <DropdownMenuSeparator /> : null}
            <OfferGroup title={group.title} offers={group.offers} current={current} onPick={props.onChange} />
          </Fragment>
        ))}
        {offline.length + none.length > 0 ? <DropdownMenuSeparator /> : null}
        {offline.length > 0 ? <OfflineItems offers={offline} /> : null}
        {none.length > 0 ? <OfferGroup offers={none} current={current} onPick={props.onChange} /> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
