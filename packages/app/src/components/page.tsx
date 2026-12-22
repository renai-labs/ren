import { Loading } from "@ren/ui/loading"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import {
  createContext,
  Fragment,
  Suspense,
  use,
  useLayoutEffect,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
} from "react"
import { createPortal } from "react-dom"
import { buttonVariants } from "@ren/ui/button"
import { Item, ItemActions, ItemGroup, ItemMedia, ItemSeparator, ItemSummary, ItemTitle } from "@ren/ui/item"
import { cn } from "cn"
import { Tabs, TabsList, TabsTrigger } from "@ren/ui/tabs"
import { Breadcrumb } from "./breadcrumb.js"

import { isBar, type PageLayout, type PageWidth } from "../lib/page-layout.js"

type PagePart = "back" | "media" | "menu" | "aside" | "leading" | "tabs" | "actions" | "footer"
type PageProps = Partial<Record<PagePart, ReactNode>> & {
  title: string
  description?: string | undefined
  width?: PageWidth | undefined
  header?: PageLayout["header"]
  loading?: boolean | undefined
  children: ReactNode
}

type Content = { children: ReactNode }
const Slots = createContext<Partial<ReturnType<typeof usePageSlots>["value"]>>({})
export const PageRoot = createContext<HTMLElement | null>(null)

export const pageBack = buttonVariants({
  variant: "ghost",
  size: "sm",
  className: "px-0 text-muted-foreground has-[>svg]:px-0",
})

export function PageActions(props: Content) {
  const slot = use(Slots).actions
  return slot ? createPortal(<Suspense fallback={null}>{props.children}</Suspense>, slot) : null
}

export function PageTools(props: Content) {
  const slot = use(Slots).tools
  return slot ? createPortal(props.children, slot) : <PageActions {...props} />
}

export function PageTabs(props: Content) {
  const { tabs, count } = use(Slots)
  useLayoutEffect(() => {
    count?.((mounted) => mounted + 1)
    return () => count?.((mounted) => mounted - 1)
  }, [count])
  return tabs ? createPortal(props.children, tabs) : null
}

function usePageSlots(classes?: { tabs: string; actions: string }) {
  const [actions, setActions] = useState<HTMLElement | null>(null)
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const [tools, setTools] = useState<HTMLElement | null>(null)
  const [mountedTabs, setMountedTabs] = useState(0)
  return {
    value: { actions, tabs, tools, count: setMountedTabs },
    mountedTabs,
    actions: <div ref={setActions} className={classes?.actions ?? "contents"} />,
    tabs: <div ref={setTabs} className={classes?.tabs ?? "contents"} />,
    tools: <div ref={setTools} className="contents" />,
  }
}

type Head = PageProps & { bar: boolean; tabbed: boolean; slots: ReturnType<typeof usePageSlots> }
const bands = {
  full: {
    toolbar: "h-(--ui-header) min-h-(--ui-header) px-(--ui-gutter)",
    leading:
      "hidden flex-none flex-wrap items-center gap-(--ui-space-sm) px-(--ui-gutter) pb-(--ui-gutter) has-[:not(:empty)]:flex",
  },
  grid: { toolbar: "min-h-(--ui-ctl-lg) flex-wrap", leading: "flex min-h-8 items-center" },
}
const actionRow = "flex min-w-0 items-center justify-end gap-(--ui-space-sm)"
const headingActions = "flex max-w-full flex-wrap items-center gap-2"

function PageHeading(props: Head) {
  const { bar, media, aside, menu, back, tabbed } = props
  const truncate = !media && !aside
  const actions = (className: string, extra?: ReactNode) => (
    <div data-slot="page-actions" className={className}>
      {extra}
      {props.actions}
      {props.slots.actions}
    </div>
  )
  const text = (
    <>
      <h1 data-slot="page-title">{props.title}</h1>
      {props.description ? (
        <p data-slot="page-description" title={props.description}>
          {props.description}
        </p>
      ) : null}
    </>
  )
  if (bar)
    return (
      <Breadcrumb.Bar>
        {back}
        {media}
        {text}
        {menu}
        {actions(cn(actionRow, "ms-auto flex-[1_0_auto]"), aside)}
      </Breadcrumb.Bar>
    )
  const end = media ? menu : aside
  return (
    <header className={cn("flex items-start justify-between", truncate ? "flex-wrap gap-x-4 gap-y-2" : "gap-4")}>
      {media ? (
        <div className="flex min-w-0 flex-1 items-center gap-(--ui-space-sm)">
          {media}
          <div className="flex min-w-0 flex-col gap-1">{text}</div>
        </div>
      ) : (
        <div className="flex min-w-0 flex-col gap-(--ui-space-xs)">{text}</div>
      )}
      {end ? <div className={media ? "flex pt-1" : "flex shrink-0 items-center gap-2"}>{end}</div> : null}
      {truncate && !tabbed && actions(headingActions)}
    </header>
  )
}

function PageHead(props: Head) {
  const { bar, slots, back, leading, tabbed } = props
  const classes = bar ? bands.full : bands.grid
  const head = (
    <>
      <PageHeading {...props} actions={!tabbed && props.actions} />
      <div
        data-slot="page-toolbar"
        hidden={!tabbed}
        className={cn(
          "hidden flex-none items-center justify-between gap-(--ui-space-xl) [&_[data-slot=tabs]]:scrollbar-none",
          classes.toolbar,
        )}
      >
        <div
          data-slot="page-tabs"
          className="-m-1 flex min-w-0 scrollbar-none items-center gap-(--ui-space-xs) overflow-x-auto overscroll-x-contain p-1 @max-lg/head:has-[>:not(:empty)]:basis-full"
        >
          {props.tabs}
          {slots.tabs}
        </div>
        {tabbed ? (
          <div
            data-slot={bar ? "page-tools" : "page-actions"}
            className={cn(
              actionRow,
              "min-h-(--ui-ctl) max-w-full flex-[1_0_auto] flex-wrap data-[slot=page-actions]:min-h-(--ui-ctl-lg)",
            )}
          >
            {props.actions}
            {bar ? slots.tools : slots.actions}
          </div>
        ) : null}
      </div>
      {leading ? <div className={classes.leading}>{leading}</div> : null}
    </>
  )
  if (bar) return head
  return (
    <div className="shrink-0 scrollbar-thin [scrollbar-gutter:stable] overflow-hidden">
      <div
        data-slot="page-head"
        className="@container/head mx-auto flex w-full shrink-0 flex-col gap-(--ui-space-xl) pt-(--page-inset)"
      >
        {back ? (
          <div data-slot="page-back" className="-mt-(--ui-header) -mb-(--ui-space-xs) flex h-(--ui-ctl) items-center">
            {back}
          </div>
        ) : null}
        {head}
      </div>
    </div>
  )
}

export function Page(props: PageProps) {
  const slots = usePageSlots()
  const [overlay, setOverlay] = useState<HTMLElement | null>(null)
  const width = props.width ?? "wide"
  const bar = isBar({ width, header: props.header })
  const tabbed = props.tabs !== undefined || slots.mountedTabs > 0
  return (
    <div
      ref={setOverlay}
      data-slot="page"
      data-page-width={bar ? "full" : "grid"}
      data-page-grid={bar ? undefined : width}
      className="relative flex min-h-0 w-full flex-1 flex-col"
    >
      <PageHead {...props} bar={bar} tabbed={tabbed} slots={slots} />
      <SectionLoading
        loading={props.loading ?? false}
        resource={props.title}
        className={cn(
          "flex min-h-0 flex-1 scrollbar-thin flex-col overflow-y-auto overscroll-contain has-data-[page-fill]:overflow-y-hidden",
          "[scrollbar-gutter:stable]",
          !bar && "scroll-fade-t [--scroll-fade-t-size:--spacing(6)]",
        )}
      >
        <div
          data-slot="page-body"
          className={cn(
            "flex flex-1 flex-col has-data-[page-fill]:min-h-0",
            bar
              ? "gap-(--ui-space-2xl) px-(--ui-gutter) pt-(--page-body-top,var(--ui-gutter)) pb-(--ui-gutter)"
              : "mx-auto w-full gap-(--ui-space-4xl) pt-(--ui-space-4xl) pb-(--page-inset)",
          )}
        >
          <Slots value={slots.value}>
            <PageRoot value={overlay}>
              <div className="flex flex-1 flex-col gap-8 has-data-[page-fill]:min-h-0">{props.children}</div>
            </PageRoot>
          </Slots>
          {props.footer ? (
            <div className="mt-auto flex items-center justify-between gap-4 empty:hidden">{props.footer}</div>
          ) : null}
        </div>
      </SectionLoading>
    </div>
  )
}

// oxlint-disable-next-line ren/no-comments -- With scroll, the card keeps its frame and its column names, and only its rows scroll. Its page then stops scrolling.
export function TableCard({ scroll, ...props }: Content & { className?: string | undefined; scroll?: boolean }) {
  const fill = scroll ? "" : undefined
  return <div data-slot="table-card" data-page-fill={fill} data-table-scroll={fill} {...props} />
}

type TabLabel = string | readonly [label: string, count: number | undefined, icon?: ReactNode]
type TabItems = Readonly<Record<string, TabLabel>>

export function ViewTabs<const Items extends TabItems>(props: {
  items: Items
  value: keyof Items & string
  onChange: (value: keyof Items & string) => void
  label?: string
}) {
  const known = (value: string): value is keyof Items & string => Object.hasOwn(props.items, value)
  return (
    <Tabs
      value={props.value}
      onValueChange={(next: string) => {
        if (known(next)) props.onChange(next)
      }}
    >
      <PageTabsList aria-label={props.label} items={props.items} />
    </Tabs>
  )
}

export function PageTabsList({
  items,
  ...props
}: Omit<ComponentProps<typeof TabsList>, "children"> & { items: TabItems }) {
  return (
    <TabsList {...props}>
      {Object.entries(items).map(([value, item]) => {
        const [label, count, icon] = typeof item === "string" ? [item] : item
        return (
          <TabsTrigger key={value} value={value} className="flex-none">
            {icon}
            {label}
            {typeof item !== "string" && (!icon || count !== undefined) ? (
              <span className="min-w-[1ch] text-muted-foreground tabular-nums">{count}</span>
            ) : null}
          </TabsTrigger>
        )
      })}
    </TabsList>
  )
}

type Heading = Pick<PageProps, "title" | "description">

export function SectionTitle(props: Content) {
  return (
    <h2
      data-slot="page-section-title"
      className="ui-text-regular ui-leading-normal ui-weight-semibold wrap-anywhere ui-ink-primary"
    >
      {props.children}
    </h2>
  )
}

function SectionHeading(props: Heading) {
  return (
    <div className="flex flex-col gap-1">
      <SectionTitle>{props.title}</SectionTitle>
      {props.description ? (
        <p className="ui-caption ui-leading-normal ui-weight-normal in-data-[page-width=grid]:ui-body in-data-[page-width=grid]:text-pretty">
          {props.description}
        </p>
      ) : null}
    </div>
  )
}

export function Section(props: Heading & Content & { action?: ReactNode }) {
  return (
    <section data-slot="page-section" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <SectionHeading {...props} />
        {props.action}
      </div>
      {props.children}
    </section>
  )
}

export function ToolbarSection(props: Heading & Content) {
  const slots = usePageSlots({ tabs: "flex min-w-0 items-center", actions: "flex shrink-0 items-center gap-2" })
  return (
    <section data-slot="page-section" className="flex flex-col gap-3">
      <SectionHeading {...props} />
      <div className="flex min-h-8 items-center justify-between gap-4">
        {slots.tabs}
        {slots.actions}
      </div>
      <Slots value={slots.value}>{props.children}</Slots>
    </section>
  )
}

export function Rows(props: {
  title?: string
  description?: string
  children: ReactElement | (ReactElement | ReactElement[] | null)[]
}) {
  const rows = Array.isArray(props.children) ? props.children.flat().filter(Boolean) : [props.children]
  const group = (
    <ItemGroup surface="card">
      {rows.map((child, index) => (
        <Fragment key={child?.key ?? index}>
          {index > 0 ? <ItemSeparator /> : null}
          {child}
        </Fragment>
      ))}
    </ItemGroup>
  )
  if (!props.title) return group
  return (
    <Section title={props.title} description={props.description}>
      {group}
    </Section>
  )
}

export function Row(props: {
  title: string
  badge?: ReactNode | undefined
  description?: ReactNode | undefined
  media?: ReactNode | undefined
  render?: ReactElement | undefined
  children?: ReactNode | undefined
}) {
  return (
    <Item render={props.render} data-setting-row="" className="gap-y-2">
      {props.media ? (
        <ItemMedia className="group-has-[[data-slot=item-description]]/item:translate-y-0 group-has-[[data-slot=item-description]]/item:self-center">
          {props.media}
        </ItemMedia>
      ) : null}
      <ItemSummary description={props.description}>
        {props.title}
        {props.badge}
      </ItemSummary>
      {props.children ? <ItemActions className="max-w-full min-w-0">{props.children}</ItemActions> : null}
    </Item>
  )
}

export function StackedRow(props: { title: string; aside?: ReactNode | undefined; children: ReactNode }) {
  return (
    <Item data-stacked="" data-setting-row="" className="flex-col flex-nowrap items-stretch gap-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <ItemTitle>{props.title}</ItemTitle>
        {props.aside}
      </div>
      {props.children}
    </Item>
  )
}

export function SectionLoading({
  resource,
  ...props
}: Omit<ComponentProps<typeof Loading>, "label"> & { resource: string }) {
  return <Loading {...props} label={`Loading ${resource}`} />
}

type Count = { count?: number | undefined }
const sampleRows = (row: ReactElement, length = 4) =>
  Array.from({ length }, (_, index) => <Fragment key={index}>{row}</Fragment>)

const sampleItem = (
  <Row title="Loading item" description="Details for this item">
    <span className="text-sm text-muted-foreground">Item value</span>
  </Row>
)

export function RowsSample(props: Count) {
  return <Rows>{sampleRows(sampleItem, props.count)}</Rows>
}

export function SkeletonRows({ count, ...props }: Pick<ComponentProps<typeof Loading>, "label"> & Count) {
  return (
    <Loading {...props}>
      <RowsSample count={count} />
    </Loading>
  )
}

type Column =
  | string
  | { label: string; className: string; hidden?: boolean; header?: ReactNode; sort?: "ascending" | "descending" }

type TableProps = ComponentProps<typeof Table> & {
  columns: ReadonlyArray<Column | null>
  headerClassName?: string
  bodyClassName?: string
  empty?: ReactNode
}

export function DataTable({ columns, headerClassName, bodyClassName, empty, children, ...table }: TableProps) {
  const headers = columns.flatMap((column) => {
    if (column === null) return []
    if (typeof column === "string") return <TableHead key={column}>{column}</TableHead>
    return (
      <TableHead key={column.label} className={column.className} aria-sort={column.sort}>
        {column.hidden ? <span className="sr-only">{column.label}</span> : (column.header ?? column.label)}
      </TableHead>
    )
  })
  const blank = empty !== undefined && Array.isArray(children) && children.length === 0
  return (
    <Table {...table}>
      <TableHeader>
        <TableRow className={headerClassName}>{headers}</TableRow>
      </TableHeader>
      <TableBody className={bodyClassName}>
        {blank ? <TableEmpty columns={headers.length}>{empty}</TableEmpty> : children}
      </TableBody>
    </Table>
  )
}

function CardTable(props: TableProps) {
  return (
    <TableCard>
      <DataTable {...props} />
    </TableCard>
  )
}

type Sample = Count & { columns: readonly string[] }

type TableLoadingProps = Sample & Content & { resource: string; pending: boolean }
export function TableLoading({ pending, children, resource, ...sample }: TableLoadingProps) {
  return (
    <SectionLoading resource={resource} loading={pending}>
      {pending ? <TableSample {...sample} /> : children}
    </SectionLoading>
  )
}

export function TableSample(props: Sample) {
  const cells = props.columns.map((column) => (
    <TableCell key={column}>
      <span>{column === props.columns[0] ? "Loading item" : "Item details"}</span>
    </TableCell>
  ))
  return (
    <CardTable columns={props.columns} empty="Nothing here yet">
      {sampleRows(<TableRow>{cells}</TableRow>, props.count)}
    </CardTable>
  )
}

type SkeletonProps = Omit<Partial<PageProps>, "title"> & { title?: string | undefined }

export function PageSkeleton(props: SkeletonProps) {
  return (
    <Page {...props} title={props.title ?? ""} loading>
      {props.children}
    </Page>
  )
}

export function TableEmpty(props: { columns: number; children: ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell
        colSpan={props.columns}
        className="h-24 text-center text-pretty wrap-anywhere whitespace-normal text-muted-foreground"
      >
        {props.children}
      </TableCell>
    </TableRow>
  )
}
