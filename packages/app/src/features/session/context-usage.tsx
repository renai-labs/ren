import { ContextLevel } from "@ren/chat"
import type { ChatReact } from "@ren/chat/react"
import { useState, type ReactNode } from "react"
import { Button } from "@ren/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@ren/ui/popover"
import { Separator } from "@ren/ui/separator"
import { cn } from "cn"
import { NumberFormat } from "@ren/util/number-format"
import { RouterContext } from "../../lib/router-context.js"

const rings: Readonly<Record<ContextLevel.Level, string>> = {
  normal: "text-muted-foreground",
  filling: "text-chart-3",
  full: "text-destructive",
}

function Row(props: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-7 items-center justify-between gap-4 px-2 leading-tight">
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd className="font-medium text-foreground tabular-nums">{props.children}</dd>
    </div>
  )
}

function useCost(id: string, options: { enabled: boolean }) {
  const cost = RouterContext.useRead((api) => api.link.session.usage, { id }, { ...options, staleTime: 5_000 })
  const price = cost.data && (cost.data.total ? NumberFormat.microUsd(cost.data.total) : "$0.00")
  return { cost, price }
}

function Cost(props: { sessionId: string }) {
  const { cost, price } = useCost(props.sessionId, { enabled: true })
  if (cost.isError)
    return (
      <Row label="Cost">
        <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void cost.refetch()}>
          Retry
        </Button>
      </Row>
    )
  if (!cost.data) return <Row label="Cost">—</Row>
  return (
    <>
      <Row label="Cost">{price}</Row>
      {cost.data.models > 0 ? <Row label="LLM">{NumberFormat.microUsd(cost.data.models)}</Row> : null}
      {cost.data.tools > 0 ? <Row label="Tools">{NumberFormat.microUsd(cost.data.tools)}</Row> : null}
    </>
  )
}

function useChatCost(id: string, model: string | undefined) {
  const credits = model?.startsWith("ren/") ?? false
  const { price } = useCost(id, { enabled: credits })
  return {
    description: credits && price ? `Chat cost ${price}` : undefined,
    label: credits ? (
      <span className="min-w-[6ch] text-right text-xs text-muted-foreground tabular-nums">{price ?? "—"}</span>
    ) : null,
    details: credits ? <Cost sessionId={id} /> : null,
  }
}

export function ContextUsage(props: {
  sessionId: string
  modelId?: string | undefined
  usage: ChatReact.ContextUsage | undefined
  onCompact: (() => void) | undefined
}) {
  const [open, setOpen] = useState(false)
  const usage = props.usage
  const cost = useChatCost(props.sessionId, props.modelId)
  const percent = usage?.percent
  const level = ContextLevel.of(percent)
  const words = ContextLevel.words[level]
  const used = percent === undefined ? undefined : `${percent}%`
  const value = usage && (used ?? `${NumberFormat.tokens(usage.tokens)} tokens`)
  const circle = { cx: 8, cy: 8, r: 6, fill: "none", stroke: "currentColor", strokeWidth: 2, pathLength: 100 }
  const fill = Math.min(100, percent ?? 0)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        openOnHover
        aria-label={value ? `Context ${value} used` : "Context usage"}
        aria-description={cost.description}
        render={<Button data-chat-part="context" variant="ghost" />}
      >
        {cost.label}
        <svg viewBox="0 0 16 16" className={cn("size-4 -rotate-90", rings[level])} aria-hidden>
          <circle {...circle} className="opacity-60" />
          <circle {...circle} strokeDasharray={`${fill} 100`} />
        </svg>
      </PopoverTrigger>
      <PopoverContent align="end" data-chat-part="context-popover" className="w-60 gap-0 p-1">
        <dl>
          <Row label="Context">
            {usage ? NumberFormat.count(usage.tokens) : "Not yet reported"}
            {used && ` (${used})`}
          </Row>
          {cost.details}
        </dl>
        {words ? <p className={cn("px-2 pb-1 text-xs", rings[level])}>{words}</p> : null}
        {usage && props.onCompact ? (
          <>
            <Separator className="my-1" />
            <Button
              variant="ghost"
              className="w-full justify-start"
              onClick={() => {
                setOpen(false)
                props.onCompact?.()
              }}
            >
              Compact chat
            </Button>
          </>
        ) : null}
      </PopoverContent>
    </Popover>
  )
}
