import { Loading } from "@ren/ui/loading"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import {
  createContext,
  Fragment,
  Suspense,
  use,
  useLayoutEffect,
  useState,
  type Dispatch,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type SetStateAction,
} from "react"
import { createPortal } from "react-dom"
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemSeparator,
  ItemTitle,
} from "@ren/ui/item"
import { cn } from "cn"
import { TabsList, TabsTrigger } from "@ren/ui/tabs"
import { Routing } from "../lib/routing.js"

import type { PageLayout, PageWidth } from "../lib/page-layout.js"

const columnHead = "mx-auto flex w-full shrink-0 flex-col gap-6 px-6 pt-22"
const pageBody = "flex flex-1 flex-col has-data-[page-fill]:min-h-0"
const columnBody = "mx-auto w-full gap-6 px-6 pt-6 pb-12"

type PageProps = {
  title: string
  description?: string | undefined
  back?: ReactNode | undefined
  media?: ReactNode | undefined
  menu?: ReactNode | undefined
  aside?: ReactNode | undefined
  leading?: ReactNode | undefined
  tabs?: ReactNode | undefined
  actions?: ReactNode | undefined
  width?: PageWidth | undefined
  header?: PageLayout["header"]
  footer?: ReactNode | undefined
  loading?: boolean | undefined
  shape?: string | undefined
  children: ReactNode
}

const PageActionsSlot = createContext<HTMLElement | null>(null)
const PageTabsSlot = createContext<HTMLElement | null>(null)
const PageTabsCount = createContext<Dispatch<SetStateAction<number>> | null>(null)

export function PageActions(props: { children: ReactNode }) {
  const slot = use(PageActionsSlot)
  return slot ? createPortal(<Suspense fallback={null}>{props.children}</Suspense>, slot) : null
}

export function PageTabs(props: { children: ReactNode }) {
  const slot = use(PageTabsSlot)
  const count = use(PageTabsCount)
  useLayoutEffect(() => {
    count?.((mounted) => mounted + 1)
    return () => count?.((mounted) => mounted - 1)
  }, [count])
  return slot ? createPortal(props.children, slot) : null
}

function PageHeading(props: Pick<PageProps, "title" | "description"> & { truncate?: boolean }) {
  return (
    <>
      <h1 data-slot="page-title" className="text-xl font-medium">
        {props.title}
      </h1>
      {props.description ? (
        <p
          data-slot="page-description"
          className={cn("text-sm text-muted-foreground", props.truncate && "truncate")}
          title={props.truncate ? props.description : undefined}
        >
          {props.description}
        </p>
      ) : null}
    </>
  )
}

function PageTabsRow(props: { tabs: ReactNode; onSlot: (element: HTMLElement | null) => void; actions: ReactNode }) {
  return (
    <div
      data-slot="page-toolbar"
      hidden={!props.actions}
      className={cn("flex min-h-8 flex-wrap items-center justify-between gap-x-4 gap-y-2", !props.actions && "hidden")}
    >
      <div data-slot="page-tabs" className="flex shrink-0 items-center">
        {props.tabs}
        <div ref={(node) => props.onSlot(node)} className="contents" />
      </div>
      {props.actions ? (
        <PageToolbar className="min-w-min flex-1 basis-0 justify-end **:data-[slot=input-group]:w-auto **:data-[slot=input-group]:min-w-36 **:data-[slot=input-group]:shrink **:data-[slot=input-group]:grow-0 **:data-[slot=input-group]:basis-56">
          {props.actions}
        </PageToolbar>
      ) : null}
    </div>
  )
}

function PageToolbar(props: { children: ReactNode; className?: string }) {
  return (
    <div data-slot="page-actions" className={cn("flex min-h-8 shrink-0 items-center gap-2", props.className)}>
      {props.children}
    </div>
  )
}

function PageHeader(props: PageProps) {
  const heading = <PageHeading title={props.title} description={props.description} />
  if (props.media)
    return (
      <header data-slot="page-header" className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {props.media}
          <div className="flex min-w-0 flex-col gap-1">{heading}</div>
        </div>
        {props.menu ? <div className="flex pt-1">{props.menu}</div> : null}
      </header>
    )
  if (props.aside)
    return (
      <header data-slot="page-header" className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">{heading}</div>
        <div className="flex shrink-0 items-center gap-2">{props.aside}</div>
      </header>
    )
  return (
    <header data-slot="page-header" className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
      <div className="flex min-w-0 flex-col gap-1">
        <PageHeading title={props.title} description={props.description} truncate />
      </div>
      {props.actions ? <PageToolbar>{props.actions}</PageToolbar> : null}
    </header>
  )
}

export function Page(props: PageProps) {
  const shapeId = useShapeId(props.shape ?? "page")
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [tabsSlot, setTabsSlot] = useState<HTMLElement | null>(null)
  const [mountedTabs, setMountedTabs] = useState(0)
  const width = props.width ?? "wide"
  const bar = width === "full" && props.header !== "heading"
  const tabbed = props.tabs !== undefined || mountedTabs > 0
  const actions = (
    <>
      {props.actions}
      <div ref={setSlot} className="contents" />
    </>
  )
  return (
    <div
      data-slot="page"
      data-page-width={bar ? "full" : "grid"}
      data-page-grid={bar ? undefined : width}
      className="flex min-h-0 w-full flex-1 flex-col"
    >
      {bar ? (
        <Fragment key="bar">
          <header data-slot="page-bar">
            {props.back}
            {props.media}
            <h1 data-slot="page-title">{props.title}</h1>
            {props.description ? (
              <p data-slot="page-description" title={props.description}>
                {props.description}
              </p>
            ) : null}
            {props.menu}
            <div data-slot="page-actions">
              {props.aside}
              {tabbed ? null : props.actions}
              <div ref={setSlot} className="contents" />
            </div>
          </header>
          <div data-slot="page-toolbar" hidden={!tabbed}>
            <div data-slot="page-tabs">
              {props.tabs}
              <div ref={setTabsSlot} className="contents" />
            </div>
            {tabbed && props.actions ? <div data-slot="page-tools">{props.actions}</div> : null}
          </div>
          {props.leading ? <div data-slot="page-leading">{props.leading}</div> : null}
        </Fragment>
      ) : (
        <div className="shrink-0 scrollbar-thin [scrollbar-gutter:stable] overflow-hidden">
          <div data-slot="page-head" className={columnHead}>
            {props.back ? (
              <div data-slot="page-back" className="flex">
                {props.back}
              </div>
            ) : null}
            <PageHeader {...props} actions={tabbed ? undefined : actions} />
            <PageTabsRow tabs={props.tabs} onSlot={setTabsSlot} actions={tabbed ? actions : undefined} />
            {props.leading ? (
              <div data-slot="page-leading" className="flex min-h-8 items-center">
                {props.leading}
              </div>
            ) : null}
          </div>
        </div>
      )}
      <Loading
        id={shapeId}
        loading={props.loading ?? false}
        label={`Loading ${props.title}`}
        className={cn(
          "flex min-h-0 flex-1 scrollbar-thin flex-col overflow-y-auto overscroll-contain has-data-[page-fill]:overflow-y-hidden",
          !bar && "scroll-fade-t [--scroll-fade-t-size:--spacing(6)] [scrollbar-gutter:stable]",
        )}
      >
        <div data-slot="page-body" className={cn(pageBody, !bar && columnBody)}>
          <PageActionsSlot value={slot}>
            <PageTabsSlot value={tabsSlot}>
              <PageTabsCount value={setMountedTabs}>
                <div className="flex flex-1 flex-col gap-8 has-data-[page-fill]:min-h-0">{props.children}</div>
              </PageTabsCount>
            </PageTabsSlot>
          </PageActionsSlot>
          {props.footer ? <PageFooter>{props.footer}</PageFooter> : null}
        </div>
      </Loading>
    </div>
  )
}

function PageFooter(props: { children: ReactNode }) {
  return <div className="mt-auto flex items-center justify-between gap-4 empty:hidden">{props.children}</div>
}

// oxlint-disable-next-line ren/no-comments -- With scroll, the card keeps its frame and its column names, and only its rows scroll. Its page then stops scrolling.
export function TableCard(props: { children: ReactNode; className?: string | undefined; scroll?: boolean }) {
  return (
    <div
      data-slot="table-card"
      data-page-fill={props.scroll ? "" : undefined}
      data-table-scroll={props.scroll ? "" : undefined}
      className={props.className}
    >
      {props.children}
    </div>
  )
}

export function PageTabsList(props: ComponentProps<typeof TabsList>) {
  return <TabsList {...props} />
}

export function PageTabsTrigger(props: { value: string; count?: number | undefined; children: ReactNode }) {
  return (
    // ast-grep-ignore: require-tabs-list -- callers put PageTabsTrigger inside PageTabsList
    <TabsTrigger value={props.value} className="flex-none">
      {props.children}
      {props.count === undefined ? null : <span className="text-muted-foreground tabular-nums">{props.count}</span>}
    </TabsTrigger>
  )
}

export function Section(props: {
  title: string
  description?: string | undefined
  action?: ReactNode | undefined
  children: ReactNode
}) {
  return (
    <section data-slot="page-section" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 data-slot="page-section-title" className="text-sm font-medium">
            {props.title}
          </h2>
          {props.description ? (
            <p data-slot="page-section-description" className="text-xs text-muted-foreground">
              {props.description}
            </p>
          ) : null}
        </div>
        {props.action}
      </div>
      {props.children}
    </section>
  )
}

export function ToolbarSection(props: { title: string; description?: string | undefined; children: ReactNode }) {
  const [tabs, setTabs] = useState<HTMLElement | null>(null)
  const [actions, setActions] = useState<HTMLElement | null>(null)
  return (
    <section data-slot="page-section" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 data-slot="page-section-title" className="text-sm font-medium">
          {props.title}
        </h2>
        {props.description ? (
          <p data-slot="page-section-description" className="text-xs text-muted-foreground">
            {props.description}
          </p>
        ) : null}
      </div>
      <div className="flex min-h-8 items-center justify-between gap-4">
        <div ref={setTabs} className="flex min-w-0 items-center" />
        <div ref={setActions} className="flex shrink-0 items-center gap-2" />
      </div>
      <PageActionsSlot value={actions}>
        <PageTabsSlot value={tabs}>
          <PageTabsCount value={null}>{props.children}</PageTabsCount>
        </PageTabsSlot>
      </PageActionsSlot>
    </section>
  )
}

export function Rows(props: { children: ReactNode[] }) {
  return (
    <ItemGroup surface="card">
      {props.children.map((child, index) => (
        // oxlint-disable-next-line react/no-array-index-key -- rows are positional; each child is a fixed setting row
        <Fragment key={index}>
          {index > 0 ? <ItemSeparator className="my-0" /> : null}
          {child}
        </Fragment>
      ))}
    </ItemGroup>
  )
}

export function Row(props: {
  title: string
  badge?: ReactNode | undefined
  description?: ReactNode | undefined
  media?: ReactNode | undefined
  render?: ReactElement | undefined
  indent?: boolean | undefined
  children?: ReactNode | undefined
}) {
  return (
    <Item render={props.render} data-setting-row="" data-indent={props.indent ? "" : undefined} className="gap-y-2">
      {props.media ? (
        <ItemMedia className="group-has-[[data-slot=item-description]]/item:translate-y-0 group-has-[[data-slot=item-description]]/item:self-center">
          {props.media}
        </ItemMedia>
      ) : null}
      <ItemContent>
        <ItemTitle>
          {props.title}
          {props.badge}
        </ItemTitle>
        {props.description ? <ItemDescription>{props.description}</ItemDescription> : null}
      </ItemContent>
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

export const useShapeId = (name: string) => `${Routing.useRenderedPath()}#${name}`

export function RowsSample(props: { count?: number | undefined }) {
  return (
    <Rows>
      {Array.from({ length: props.count ?? 4 }, (_, index) => (
        <Row key={index} title="Loading item" description="Details for this item">
          <span className="text-sm text-muted-foreground">Item value</span>
        </Row>
      ))}
    </Rows>
  )
}

export function SkeletonRows(props: {
  id?: string | undefined
  count?: number | undefined
  label?: string | undefined
}) {
  return (
    <Loading id={props.id} label={props.label}>
      <RowsSample count={props.count} />
    </Loading>
  )
}

export function TableSample(props: { columns: ReadonlyArray<string>; count?: number | undefined }) {
  return (
    <TableCard>
      <Table>
        <TableHeader>
          <TableRow>
            {props.columns.map((column) => (
              <TableHead key={column}>{column}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.count === 0 ? <TableEmpty columns={props.columns.length}>Nothing here yet</TableEmpty> : null}
          {Array.from({ length: props.count ?? 4 }, (_, index) => (
            <TableRow key={index}>
              {props.columns.map((column) => (
                <TableCell key={column}>
                  <span>{column === props.columns[0] ? "Loading item" : "Item details"}</span>
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  )
}

export function PageSkeleton(props: {
  title?: string | undefined
  description?: string | undefined
  width?: PageWidth | undefined
  header?: PageLayout["header"]
  actions?: ReactNode | undefined
  tabs?: ReactNode | undefined
  shape?: string | undefined
  children?: ReactNode | undefined
}) {
  return (
    <Page
      shape={props.shape}
      title={props.title ?? ""}
      description={props.description}
      width={props.width}
      header={props.header}
      actions={props.actions}
      tabs={props.tabs}
      loading
    >
      {props.children ?? <RowsSample />}
    </Page>
  )
}

export function TableEmpty(props: { columns: number; children: ReactNode }) {
  return (
    <TableRow className="hover:bg-transparent">
      <TableCell colSpan={props.columns} className="h-24 text-center text-muted-foreground">
        {props.children}
      </TableCell>
    </TableRow>
  )
}
