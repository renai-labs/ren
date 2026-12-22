export * as TaskLayout from "./task-layout.js"

export const header = "text-sm"
export const scroller = "@container flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain"
export const body = "flex w-full flex-col @3xl:flex-row"
const main =
  "flex w-full min-w-0 flex-1 flex-col self-start p-[32px_16px_24px] *:mx-auto *:w-full *:max-w-[730px] @3xl:pt-[56px] @3xl:pe-(--ui-space-4xl) @3xl:pb-(--ui-detail-bottom) @3xl:ps-[clamp(32px,6cqw,96px)]"
const properties =
  "flex shrink-0 flex-col gap-(--ui-detail-gap) p-[0_16px_48px] @3xl:p-[60px_24px_48px] [&>section>h2]:mb-(--ui-space-sm) [&>section>h2]:ui-label"
export const article = `${main} gap-(--ui-space-4xl)`
export const aside = `${properties} @3xl:w-[clamp(var(--ui-detail-min),36cqw,600px)]`
export const automation = {
  article: `${main} gap-(--ui-space-5xl)`,
  aside: `${properties} @3xl:w-[clamp(var(--ui-detail-min),30cqw,400px)]`,
}
export const sectionTitle = "mb-1 text-sm text-muted-foreground"
export const title =
  "resize-none rounded-none border-0 bg-transparent p-0 wrap-break-word shadow-none focus-visible:ring-0 dark:bg-transparent"
export const property =
  "-ml-2.5 w-fit max-w-full min-w-0 justify-start gap-2 rounded-full px-2.5 [&_svg:not([class*='text-'])]:text-muted-foreground"
