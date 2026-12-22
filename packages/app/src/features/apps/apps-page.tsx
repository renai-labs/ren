import { IconChevronRight } from "@tabler/icons-react"
import { Apps } from "@ren/client"
import { AppRegistryPages, Debounce } from "@ren/client/react"
import type { ReactNode } from "react"
import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { getRouteApi, Link } from "@tanstack/react-router"
import { Button } from "@ren/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@ren/ui/collapsible"
import { AppGrid, AppListingSample, AppRowSample, AppSection } from "../../components/app-list.js"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { useCreateApp } from "../../components/add-app-dialog.js"
import { EmptyState, RetryLoad } from "../../components/empty-state.js"
import { Page, PageActions, ViewTabs, SectionLoading } from "../../components/page.js"
import { useProfileDialog } from "../../components/profile-dialog.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { Pages } from "../../lib/pages.js"
import { AppRegistryLists } from "../../lib/app-registry.js"
import { libraryPages } from "../../lib/page-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { AppCategories } from "./app-categories.js"
import { useCatalogRows } from "./use-catalog.js"
import { useAppList } from "../../lib/use-app.js"
import { LoadMore, pagination } from "../../components/load-more.js"
import type { CatalogApp } from "../../lib/apps.js"
import { Search } from "@ren/schema/search"

const route = getRouteApi("/_authed/_shell/apps/")

type CatalogSearch = { query: string; needle: string; onAdd: (app: CatalogApp) => void }
type Rows = Pick<CatalogSearch, "onAdd"> & { apps: ReadonlyArray<CatalogApp> }
type Paging = Partial<ReturnType<typeof pagination>>

function AppGridSample(props: { count: number }) {
  return (
    <AppGrid label="Loading apps">
      <AppRowSample count={props.count} />
    </AppGrid>
  )
}

function CatalogMore(props: Paging) {
  if (!props.onMore) return null
  return (
    <LoadMore more={props.more ?? false} onMore={props.onMore} failed={props.failed} loading={props.fetching}>
      <AppGridSample count={4} />
    </LoadMore>
  )
}

type Listing = Rows &
  Paging & { label: string; query: string; empty: string; count?: number | undefined; failure?: ReactNode }

function CatalogResults(props: Listing & { pending: boolean; gridSize?: number }) {
  const sample = props.gridSize ? <AppGridSample count={props.gridSize} /> : <AppListingSample title={props.label} />
  return (
    <SectionLoading resource="apps" loading={props.pending}>
      {props.pending ? sample : <CatalogList {...props} heading={!props.gridSize} />}
    </SectionLoading>
  )
}

function CatalogList(props: Listing & { heading?: boolean }) {
  const row = useCatalogRows(props.apps, props.onAdd)
  if (props.apps.length === 0 && !props.more)
    return props.failure ?? <EmptyState>{Search.empty(props.query, props.empty)}</EmptyState>
  const rows = props.apps.map(row)
  return (
    <div className="flex flex-col gap-0.5">
      {props.heading ? (
        <AppSection title={props.label} count={props.count}>
          {rows}
        </AppSection>
      ) : (
        <AppGrid label={props.label}>{rows}</AppGrid>
      )}
      <CatalogMore {...props} />
      {props.failure}
    </div>
  )
}

type First = Pick<ReturnType<typeof useAppList>, "pending" | "apps"> & { list?: ReturnType<typeof useAppList>["list"] }

type Registry = CatalogSearch & { first: First; category?: AppCategories.Category }

function useRegistry(props: Registry) {
  const { api, client, queryClient } = RouterContext.useRouterContext()
  const category = props.category
  const waiting = props.query.trim() !== props.needle
  const registry = useInfiniteQuery({
    ...AppRegistryPages.options(client, props.needle, category?.slug),
    enabled: !waiting,
    placeholderData: keepPreviousData,
  })
  const preview = waiting || registry.isPending || registry.isPlaceholderData
  const items = registry.data?.pages.flatMap((page) => page.items) ?? []
  if (!preview) return { registry, preview, listed: items }
  const all = queryClient.getQueryData(AppRegistryPages.options(client, "", category?.slug).queryKey)
  const featured = category
    ? undefined
    : queryClient.getQueryData(AppRegistryLists.bySlugs(api, AppCategories.featured).queryKey)
  return {
    registry,
    preview,
    listed: Pages.preview(
      featured?.items,
      all?.pages.flatMap((page) => page.items),
      items,
    ),
  }
}

function RegistryResults(props: Registry) {
  const category = props.category
  const { registry, preview, listed } = useRegistry(props)
  const first = props.first
  const failure = [first.list, registry].find((query) => query?.isLoadingError)
  const picked = new Set(category ? first.apps.map((app) => app.id) : [])
  const apps = listed.filter((app) => !picked.has(app.id)).map(Apps.fromRegistry)
  const results = [...Apps.matching(first.apps, props.query), ...(preview ? Apps.matching(apps, props.query) : apps)]
  const section = category
    ? {
        label: category.title,
        empty: `No apps in ${category.title} yet`,
        gridSize: Math.max(category.apps.length, 6),
      }
    : { label: "All apps", empty: "No apps yet" }
  return (
    <CatalogResults
      {...section}
      {...props}
      {...(preview ? {} : pagination(first.list?.hasNextPage ? first.list : registry))}
      pending={!results.length && (first.pending || preview)}
      failure={failure ? <RetryLoad resource="apps" query={failure} /> : null}
      apps={results}
    />
  )
}

function AppResults(props: CatalogSearch) {
  return <RegistryResults {...props} first={useAppList({})} />
}

function FeaturedApps(props: CatalogSearch & { category?: AppCategories.Category }) {
  const slugs = props.category?.apps ?? AppCategories.featured
  const { api } = RouterContext.useRouterContext()
  const listed = useQuery({ ...AppRegistryLists.bySlugs(api, slugs), enabled: slugs.length > 0 })
  const found = new Map((listed.data?.items ?? []).map((app) => [app.slug, Apps.fromRegistry(app)]))
  const pick = (slug: string) => found.get(slug) ?? []
  const pending = slugs.length > 0 && listed.isPending
  const row = useCatalogRows(props.category ? [] : [...found.values()], props.onAdd)
  if (props.category) return <RegistryResults {...props} first={{ apps: slugs.flatMap(pick), pending }} />
  const sections = AppCategories.list.flatMap((category) => {
    const count = Math.min(category.apps.length, AppCategories.featuredLimit)
    if (pending) return [<AppListingSample key={category.slug} title={category.title} count={count} />]
    const apps = category.apps.flatMap(pick).slice(0, count)
    if (!apps.length) return []
    const heading = (
      <Link
        to="/apps"
        search={{ category: category.slug }}
        className="group/category inline-flex items-center gap-(--ui-space-xs) rounded-(--ui-r-sm) text-base ui-weight-medium ui-ink-primary outline-none focus-visible:ui-flat focus-visible:ui-focus-ring"
      >
        {category.title}
        <IconChevronRight className="size-(--ui-icon-sm) ui-ink-muted transition-transform duration-150 ease-out group-hover/category:translate-x-0.5" />
      </Link>
    )
    return [
      <AppSection key={category.slug} title={category.title} heading={heading}>
        {apps.map(row)}
      </AppSection>,
    ]
  })
  if (!sections.length) return <AppResults query="" needle="" onAdd={props.onAdd} />
  return (
    <SectionLoading resource="apps" loading={pending}>
      <div className="flex flex-col gap-10">{sections}</div>
    </SectionLoading>
  )
}

function InstalledApps(props: CatalogSearch) {
  const own = useAppList({ connected: true })
  if (own.list.isLoadingError) return <RetryLoad resource="installed apps" query={own.list} />
  const apps = Apps.matching(own.apps, props.query)
  return (
    <CatalogResults
      {...props}
      {...pagination(own.list)}
      pending={own.pending}
      label="Installed"
      count={props.query ? apps.length : own.total}
      apps={apps}
      empty="No apps installed yet"
    />
  )
}

function SpaceApps(props: { name: string; children: ReactNode }) {
  return (
    <Collapsible defaultOpen render={<section aria-label={props.name} />} className="flex flex-col gap-2">
      <h2 className="text-sm font-medium">
        <CollapsibleTrigger
          render={<Button variant="ghost" size="sm" className="group/space -ms-(--ui-gutter) rtl:-ml-2" />}
        >
          <IconChevronRight
            data-icon="inline-start"
            className="text-muted-foreground transition-transform duration-150 ease-out group-aria-expanded/space:rotate-90 motion-reduce:transition-none"
          />
          {props.name}
        </CollapsibleTrigger>
      </h2>
      <CollapsibleContent>
        <AppGrid label={props.name}>{props.children}</AppGrid>
      </CollapsibleContent>
    </Collapsible>
  )
}

function OrganizationApps(props: CatalogSearch) {
  const own = useAppList({})
  const spaceName = useSpaces().spaceName
  const create = useCreateApp()
  const shown = Apps.matching(own.apps, props.query)
  const row = useCatalogRows(shown, props.onAdd)
  const groups = [...Map.groupBy(shown, (app) => app.ownerSpaceId ?? "")]
    .map(([spaceId, apps]) => ({ spaceId, name: spaceName(spaceId), apps }))
    .toSorted((left, right) => left.name.localeCompare(right.name))
  const empty = !own.pending && !groups.length && !own.list.hasNextPage
  const fallback = own.list.isLoadingError ? (
    <RetryLoad resource="organization apps" query={own.list} />
  ) : (
    create.empty(props.query)
  )
  return (
    <>
      <PageActions>{create.action}</PageActions>
      {empty ? (
        fallback
      ) : (
        <SectionLoading resource="apps" loading={own.pending}>
          {own.pending ? (
            <AppListingSample title="Organization" />
          ) : (
            <div className="flex flex-col gap-8">
              {groups.map((group) => (
                <SpaceApps key={group.spaceId} name={group.name}>
                  {group.apps.map(row)}
                </SpaceApps>
              ))}
              <CatalogMore {...pagination(own.list)} />
            </div>
          )}
        </SectionLoading>
      )}
      {create.dialog}
    </>
  )
}

function ManagedApps(props: CatalogSearch) {
  const { api } = RouterContext.useRouterContext()
  const registry = useQuery(AppRegistryLists.all(api))
  if (registry.isLoadingError) return <RetryLoad resource="managed apps" query={registry} />
  const managed = (registry.data?.items ?? []).filter((app) => app.managed).map(Apps.fromRegistry)
  return (
    <CatalogResults
      {...props}
      pending={registry.isPending}
      label="Managed by Ren"
      apps={Apps.matching(managed, props.query)}
      empty="No managed apps yet"
    />
  )
}

function Catalog(props: { category: AppCategories.Category | undefined }) {
  const tab = route.useSearch({ select: (search) => search.tab }) ?? "all"
  const navigate = route.useNavigate()
  const { query, toolbar } = useToolbarSearch("Search apps")
  const profile = useProfileDialog()
  const needle = Debounce.useValue(query.trim(), 150)
  const results = { query, needle: query.trim() ? needle : "", onAdd: profile.pick }
  const category = props.category
  const Content = {
    all: query.trim() ? AppResults : FeaturedApps,
    managed: ManagedApps,
    organization: OrganizationApps,
    installed: InstalledApps,
  }[tab]
  const tabs = category ? undefined : (
    <ViewTabs
      value={tab}
      items={{ all: "All", managed: "Managed", organization: "Organization", installed: "Installed" }}
      onChange={(tab) => void navigate({ search: tab === "all" ? {} : { tab }, replace: true })}
    />
  )
  const back = category ? <Breadcrumb.Apps>{category.title}</Breadcrumb.Apps> : undefined
  const { title, description } = category ?? libraryPages.apps
  return (
    <div data-screen="apps" className={category ? "relative flex min-h-0 flex-1 flex-col" : "contents"}>
      <Page {...libraryPages.apps} title={title} description={description} back={back} actions={toolbar} tabs={tabs}>
        {category ? <FeaturedApps {...results} category={category} /> : <Content {...results} />}
        {profile.dialog}
      </Page>
    </div>
  )
}

export function AppsPage() {
  const category = route.useSearch({ select: (search) => search.category })
  return <Catalog key={category} category={category ? AppCategories.find(category) : undefined} />
}
