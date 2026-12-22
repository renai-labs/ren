import { getRouteApi } from "@tanstack/react-router"
import { useState } from "react"
import { Apps, type AppProfileInfo, type AppProfileReach, type SpaceInfo } from "@ren/client"
import { useQuery } from "@tanstack/react-query"
import { IconApps, IconPlus, IconTrash } from "@tabler/icons-react"
import { toast } from "@ren/ui/sonner"
import { AddAppDialog, useCreateApp } from "../../components/add-app-dialog.js"
import { actionButton } from "../../components/action-form.js"
import {
  AppGrid,
  AppListingSample,
  AppRow,
  catalogRow,
  AppSection,
  SampleRows,
  useAppDependencies,
  useOpenApp,
} from "../../components/app-list.js"
import { EmptyState } from "../../components/empty-state.js"
import { appRowActions, type AppsTableRow } from "../../components/apps-table.js"
import { PageActions, PageTabs, ViewTabs, SectionLoading } from "../../components/page.js"
import { LoadMore } from "../../components/load-more.js"
import { PagedResource } from "../../components/resource-table.js"
import { afterRemoval } from "../../components/space-removal.js"
import type { RowMenuItem } from "../../components/row-menu.js"
import { useShown } from "../../lib/use-shown.js"
import { fromSpace, useAccountSheet } from "../../components/profile-dialog.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { Search } from "@ren/schema/search"
import { reportFailure } from "../../lib/errors.js"
import { useProfileAccess } from "../../lib/use-app-profiles.js"
import { useApps, useAppList } from "../../lib/use-app.js"
import { source } from "../../lib/apps.js"
import { useSpace } from "./use-space.js"
import { RouterContext } from "../../lib/router-context.js"
import { SpaceFrame } from "./space-frame.js"

const route = getRouteApi("/_authed/_shell/spaces/$spaceId/apps")

const names = (profiles: ReadonlyArray<AppProfileInfo>) => profiles.map((profile) => `“${profile.name}”`).join(", ")

function useRemoveApp(space: SpaceInfo) {
  const access = useProfileAccess(space.id)
  const membership = space.membershipId ? "joined" : "shared"
  const shape = space.kind === "private" ? "ownPrivate" : membership
  return ({ app, profiles, partOf }: AppsTableRow): RowMenuItem | undefined => {
    const { removable, locked, everywhere } = Object.groupBy(profiles, (profile) => {
      if (profile.allSpaces) return "everywhere"
      if (profile.kind !== "shared" || !Apps.listsSpace(profile, space.id)) return "other"
      return profile.canRemove.includes(shape) ? "removable" : "locked"
    })
    if (!removable) return undefined
    const warning = partOf?.length && `${Apps.listNames(partOf)} will show “Needs ${app.name}”.`
    const notes = [
      everywhere &&
        `${names(everywhere)} ${everywhere.length === 1 ? "stays because it is" : "stay because they are"} in every space.`,
      locked && `Only an admin can remove ${names(locked)} from ${space.name}.`,
    ]
      .filter(Boolean)
      .join(" ")
    const loss = notes
      ? `${space.name} stops using ${names(removable)}.`
      : `The agent in ${space.name} loses ${app.name}.`
    return {
      label: `Remove from ${space.name}`,
      icon: IconTrash,
      confirm: {
        title: `Remove ${app.name} from ${space.name}?`,
        description: [loss, "Accounts with a sign-in are kept.", notes, warning].filter(Boolean).join(" "),
        action: `Remove ${app.name}`,
      },
      onSelect: () =>
        Promise.all(removable.map(access.remove)).then(
          (infos) => {
            const settings = infos.filter((info) => afterRemoval(info) === "kept")
            const kept = settings.length && `Find ${names(settings)} in Settings → Credentials.`
            const description = [kept, notes].filter(Boolean).join(" ")
            toast.success(`${app.name} removed from ${space.name}`, description ? { description } : {})
          },
          reportFailure(`Couldn’t remove ${app.name} from ${space.name}`),
        ),
    }
  }
}

function CustomApps({ space, query }: { space: SpaceInfo; query: string }) {
  const open = useOpenApp()
  const create = useCreateApp(space)
  const { list, apps, pending } = useAppList({ spaceId: space.id })
  const owned = Apps.matching(
    apps.filter((app) => app.ownerSpaceId === space.id),
    query,
  )
  const empty = list.isSuccess && !list.hasNextPage && !owned.length
  const rows = owned.map((app) => <AppRow key={app.id} {...catalogRow(app, open)} />)
  return (
    <>
      {empty ? (
        create.empty(query)
      ) : (
        <PagedResource resource="apps" list={list}>
          <SpaceFrame name="apps">
            <AppGrid label={`Apps made in ${space.name}`}>{pending ? <SampleRows count={4} /> : rows}</AppGrid>
          </SpaceFrame>
        </PagedResource>
      )}
      {create.dialog}
    </>
  )
}

const groupProfiles = (reach: AppProfileReach) => Map.groupBy(reach.profiles, (profile) => profile.appId)
const noProfiles = groupProfiles({ profiles: [] })

function useInstalledApps(spaceId: string, query: string) {
  const { api } = RouterContext.useRouterContext()
  const reach = useQuery({
    ...api["app-profile-reach"].space.profiles.queryOptions({ id: spaceId }),
    refetchOnWindowFocus: "always",
    select: groupProfiles,
  })
  const byApp = reach.data ?? noProfiles
  const catalog = useApps([...byApp.keys()])
  const pending = reach.isPending || catalog.pending
  const installed = [...byApp].flatMap(([id, profiles]) => {
    const app = catalog.of(id)
    const usedIn = [...new Set(profiles.map((one) => source(one, spaceId)))].join(", ")
    return app ? [{ app, profiles, usedIn }] : []
  })
  const parents = Map.groupBy(
    installed.flatMap(({ app }) => [...new Set(app.dependsOn)].map((slug) => ({ slug, name: app.name }))),
    (part) => part.slug,
  )
  const deps = useAppDependencies([...parents.keys()])
  const shown = useShown(
    installed.filter(({ app, usedIn }) => Search.matches(query, app.name, app.description, usedIn)),
  )
  const details = (row: AppsTableRow): AppsTableRow => {
    const { app, profiles } = row
    const direct = app.dependsOn
    const all = new Set([...direct, ...direct.flatMap(deps.children)])
    const bundle = Apps.isBundle(app) && profiles.every((profile) => !profile.items.length)
    const signIn = (bundle ? direct : []).flatMap((slug) => {
      const part = deps.direct(slug)
      const here = part && byApp.get(part.id)
      return part && here && Apps.waitsForUser(Apps.statusOf(part, here)) ? [part] : []
    })
    return {
      ...row,
      bundle: bundle ? { total: direct.length, signIn } : undefined,
      partOf: parents.get(app.slug)?.map((part) => part.name) ?? [],
      needs: [...all].flatMap((slug) => {
        const needed = deps.direct(slug) ?? deps.nested(slug)
        return needed && !byApp.has(needed.id) ? [needed] : []
      }),
    }
  }
  const hidden = reach.error?.name === "NotFoundError" || reach.error?.name === "ForbiddenError"
  return { hidden, pending, byApp, details, total: installed.length, shown }
}

export function SpaceAppsTab() {
  const space = useSpace()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const { query, toolbar } = useToolbarSearch("Search apps")
  const { hidden, byApp, pending, details, total, shown } = useInstalledApps(space.id, query)
  const account = useAccountSheet(search.app, fromSpace(space))
  const [adding, setAdding] = useState(false)
  const add = () => setAdding(true)
  const create = actionButton("Add app", add, { icon: IconPlus, variant: "default" })
  const actions = { ...account.actions, remove: useRemoveApp(space) }
  if (hidden) return <SpaceFrame.Empty>Only members of this space see its apps.</SpaceFrame.Empty>
  const installed = () => {
    if (pending) return <AppListingSample title="Installed" count={4} />
    if (shown.items.length)
      return (
        <SpaceFrame name="apps">
          <AppSection title="Installed" count={total}>
            {shown.items.map((row) => (
              <AppRow key={row.app.id} {...appRowActions(details(row), actions)} />
            ))}
          </AppSection>
        </SpaceFrame>
      )
    if (query.trim()) return <EmptyState>{Search.empty(query, "No apps")}</EmptyState>
    return (
      <EmptyState page icon={<IconApps />} title={`No apps in ${space.name} yet`} action={create}>
        Add an app to use its tools in any chat in this space.
      </EmptyState>
    )
  }
  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageTabs>
        <ViewTabs
          items={{ installed: "Installed", custom: "Custom" }}
          value={search.show ?? "installed"}
          onChange={(next) =>
            void navigate({
              search: (previous) => ({ ...previous, show: next === "custom" ? "custom" : undefined }),
              replace: true,
            })
          }
        />
      </PageTabs>
      <SpaceFrame.Tools>{toolbar}</SpaceFrame.Tools>
      <PageActions>{create}</PageActions>
      <AddAppDialog
        space={space}
        added={new Set(byApp.keys())}
        open={adding}
        onOpenChange={setAdding}
        onPick={account.pick}
      />
      {search.show === "custom" ? (
        <CustomApps space={space} query={query} />
      ) : (
        <>
          <SectionLoading resource="apps" loading={pending}>
            {installed()}
          </SectionLoading>
          <LoadMore more={shown.more} onMore={shown.next} />
        </>
      )}
      {account.sheet(account.id ? (byApp.get(account.id) ?? []) : [])}
    </div>
  )
}
