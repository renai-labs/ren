import type { BillingSummary } from "@ren/client"
import { Card, CardDescription, CardFooter, CardHeader, CardTitle } from "@ren/ui/card"
import { formatUsd } from "@ren/ui/format"
import { cn } from "cn"
import { Progress } from "@ren/ui/progress"
import { Insights } from "../lib/insights.js"

const dollars = (microUsd: number) => formatUsd(Insights.dollars(microUsd), { compact: false })

export function CreditsCard(props: { billing: BillingSummary }) {
  const { available, granted, depleted } = Insights.credits(props.billing)
  return (
    <Card>
      <CardHeader>
        <CardDescription>Credits</CardDescription>
        <CardTitle className={cn("text-xl tabular-nums", depleted && "text-destructive")}>
          {dollars(available)}
        </CardTitle>
        {granted ? <CardDescription>of {dollars(granted)} remaining</CardDescription> : null}
      </CardHeader>
      {granted ? (
        <CardFooter className="mt-auto">
          <UsageMeter
            title="Credits remaining"
            percent={Math.min(100, (available / granted) * 100)}
            className={cn("w-full", depleted && "**:data-[slot=progress-indicator]:bg-destructive")}
          />
        </CardFooter>
      ) : null}
    </Card>
  )
}

const meterStyle = "**:data-[slot=progress-indicator]:bg-chart-1 **:data-[slot=progress-track]:bg-secondary"

function UsageMeter(props: { title: string; percent: number | null; className?: string }) {
  return <Progress value={props.percent ?? 0} aria-label={props.title} className={cn(meterStyle, props.className)} />
}
