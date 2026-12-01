import { Slider } from "@base-ui/react/slider"
import { useState } from "react"
import { BILLING_URL } from "../../lib/links.js"
import { ChevronRightIcon } from "../ui/icons.js"
import {
  BROWSER_HOURS_PER_USD,
  COMPUTE_HOURS_PER_USD,
  TEAM_TIER_MAX,
  TEAM_TIER_MIN,
  TEAM_TIERS,
} from "./pricing-data.js"

const LAST = TEAM_TIERS.length - 1

const count = (value: number) => value.toLocaleString("en-US")

const tierAt = (step: number) => TEAM_TIERS.at(step) ?? TEAM_TIER_MIN

export function TeamPlan() {
  const [step, setStep] = useState(0)
  const tier = tierAt(step)

  return (
    <article className="grid gap-8 rounded-lg bg-l-surface p-6 md:grid-cols-2 lg:p-8 xl:grid-cols-[280fr_376fr_520fr] xl:gap-10">
      <div>
        <h2 className="l-title-sm text-l-fg">Team</h2>
        <p className="mt-3 flex flex-wrap items-baseline gap-x-2.5">
          <span className="l-display text-l-fg tabular-nums lg:l-display-lg">${count(tier)}</span>
          <span className="l-small text-l-muted">/ month</span>
        </p>
        <p className="mt-3 l-body text-l-muted">Ren credits pay for AI models, compute and apps managed by Ren.</p>
      </div>

      <div>
        <p className="l-small text-l-muted">Everything in Free, plus</p>
        <ul className="mt-3 l-dots l-small text-l-fg">
          <li>
            Up to <strong className="font-medium tabular-nums">${count(tier)}</strong> of AI inference, at API prices
          </li>
          <li>
            Up to <strong className="font-medium tabular-nums">{count(tier * COMPUTE_HOURS_PER_USD)} hours</strong> of
            compute
          </li>
          <li>
            Up to <strong className="font-medium tabular-nums">{count(tier * BROWSER_HOURS_PER_USD)} hours</strong> of
            browser use
          </li>
          <li>
            Search, scraping and lead data from <strong className="font-medium">90+ apps</strong> like Firecrawl and
            Apollo.io. No API keys, covered by Ren.
          </li>
        </ul>
      </div>

      <div className="flex flex-col justify-between gap-6 border-l-line max-xl:border-t max-xl:pt-8 md:max-xl:col-span-2 xl:border-l xl:pl-10">
        <div>
          <p className="flex items-center justify-between gap-4 l-label text-l-fg">
            <span>Monthly plan</span>
            <span className="tabular-nums">${count(tier)} / month</span>
          </p>
          <Slider.Root
            className="mt-4"
            value={step}
            onValueChange={(value) => setStep(value)}
            min={0}
            max={LAST}
            largeStep={4}
            thumbAlignment="edge"
          >
            <Slider.Control className="relative flex h-4 cursor-pointer touch-none items-center select-none before:absolute before:inset-x-0 before:-inset-y-3">
              <Slider.Track className="relative h-1 w-full rounded-full bg-l-soft select-none">
                {TEAM_TIERS.slice(1).map((stop, index) => (
                  <span
                    key={stop}
                    aria-hidden
                    className="absolute top-1/2 size-1 -translate-1/2 rounded-full bg-l-muted"
                    style={{ left: `calc(8px + (100% - 16px) * ${index + 1} / ${LAST})` }}
                  />
                ))}
                <Slider.Indicator className="rounded-full bg-l-fg select-none" />
                <Slider.Thumb
                  aria-label="Monthly plan"
                  getAriaValueText={(_, value) => `$${count(tierAt(value))} per month`}
                  className="size-4 rounded-full bg-l-fg transition-[scale] duration-150 ease-(--l-ease-out) select-none has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-l-fg data-dragging:scale-110"
                />
              </Slider.Track>
            </Slider.Control>
          </Slider.Root>
          <p aria-hidden className="mt-2.5 flex justify-between font-l-mono text-[13px]/5 text-l-muted">
            <span>${count(TEAM_TIER_MIN)}</span>
            <span>${count(TEAM_TIER_MAX)}</span>
          </p>
        </div>
        <a href={BILLING_URL} className="l-btn w-full l-btn-solid">
          Choose Team
          <ChevronRightIcon />
        </a>
      </div>
    </article>
  )
}
