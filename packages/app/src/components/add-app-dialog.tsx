import { lazy, useState, useTransition } from "react"
import { IconChevronRight, IconPlus } from "@tabler/icons-react"
import { Button, buttonVariants } from "@ren/ui/button"
import { Dialog, DialogPanel } from "@ren/ui/dialog"
import { Picker } from "./picker.js"
import { toast } from "@ren/ui/sonner"
import { AppGrid, AppRow, catalogRow, SampleRows, useAddButton } from "./app-list.js"
import { EmptyState } from "./empty-state.js"
import { LoadMore } from "./load-more.js"
import { fromSpace, useAddManaged } from "./profile-dialog.js"
import { Loading } from "@ren/ui/loading"
import { Search } from "@ren/schema/search"
import type { CatalogApp } from "../lib/apps.js"
import { reportFailure } from "../lib/errors.js"
import { useSpaces } from "../lib/use-spaces.js"
import { AppRegistryPages } from "@ren/client/react"
import { RouterContext } from "../lib/router-context.js"

type AppPicker = {
  space: { id: string; name: string }
  added: ReadonlySet<string>
  onPick: (app: CatalogApp) => void
  open: boolean
  onOpenChange: (open: boolean) => void
}

const loadEditor = () => import("./custom-app-dialog.js")
const CustomAppDialog = lazy(() => loadEditor().then((module) => ({ default: module.CustomAppDialog })))
const preload = () => void loadEditor()

export function useCreateApp(space?: AppPicker["space"]) {
  const [creating, setCreating] = useState(false)
  const [pending, start] = useTransition()
  const open = () => start(() => setCreating(true))
  const button = (
    <Button onPointerEnter={preload} onFocus={preload} onClick={open} disabled={pending}>
      <IconPlus data-icon="inline-start" />
      Create app
    </Button>
  )
  return {
    open,
    action: button,
    empty: (query: string) => (
      <EmptyState action={query.trim() ? undefined : button}>
        {Search.empty(query, `No apps made in ${space?.name ?? "your organization"} yet.`)}
      </EmptyState>
    ),
    dialog: creating ? <CustomAppDialog spaceId={space?.id} onClose={() => setCreating(false)} /> : null,
  }
}

const addNext = (
  <span aria-hidden className={buttonVariants({ variant: "outline", size: "sm", className: "pointer-events-none" })}>
    Add
    <IconChevronRight data-icon="inline-end" />
  </span>
)

function AppResults({ space, query, added, onPick }: AppPicker & { query: string }) {
  const { api, client } = RouterContext.useRouterContext()
  const target = fromSpace({ ...useSpaces().space(space.id), id: space.id, name: space.name })
  const addManaged = useAddManaged()
  const search = AppRegistryPages.useSearch({ client, api, query, added, preview: true })
  const addButton = useAddButton((app: CatalogApp) =>
    addManaged(app, target).then(
      () => toast.success(`${app.name} added to ${space.name}`, { description: "Uses Ren credits." }),
      reportFailure(`Couldn’t add ${app.name} to ${space.name}`),
    ),
  )
  const action = (app: CatalogApp) => {
    if (!search.managed(app.id)) return addNext
    return (
      <span className="flex items-center gap-3">
        <span className="text-xs text-muted-foreground">Ren credits</span>
        {addButton(app, { label: `Add ${app.name} to ${space.name}` })}
      </span>
    )
  }
  const sample = (count: number) => (
    <Loading label="Loading apps">
      <SampleRows compact count={count} />
    </Loading>
  )
  return (
    <AppGrid
      label="Apps"
      data-part="results"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-(--ui-space-xl) pb-(--ui-gutter)"
    >
      {search.loading ? sample(8) : null}
      {!search.loading && !search.found.length && !search.more ? (
        <p className="py-12 text-center text-sm text-muted-foreground">
          {Search.empty(query, `${space.name} has every app`)}
        </p>
      ) : null}
      {search.found.map((app) => (
        <AppRow key={app.id} compact {...catalogRow(app, onPick)} action={action(app)} />
      ))}
      <LoadMore more={search.more} onMore={search.loadMore} />
      {search.loadingMore ? sample(3) : null}
    </AppGrid>
  )
}

export function AddAppDialog(props: AppPicker) {
  const [query, setQuery] = useState("")
  const create = useCreateApp(props.space)
  const choose = (app?: CatalogApp) => {
    props.onOpenChange(false)
    if (app) props.onPick(app)
    else create.open()
  }
  return (
    <>
      <Dialog open={props.open} onOpenChange={props.onOpenChange}>
        <DialogPanel
          title={`Add apps to ${props.space.name}`}
          description="Pick the apps this space can use. You can add more later."
          data-dialog="add-app"
          flush
          className="flex flex-col gap-0"
        >
          <div data-part="search" className="px-(--ui-space-3xl) pb-(--ui-gutter)">
            <Picker.SearchField
              groupClassName="h-(--ui-ctl-lg)"
              label="Search apps"
              value={query}
              onChange={setQuery}
            />
          </div>
          <AppResults query={query} {...props} onPick={choose} />
          <p className="flex min-h-(--ui-detail-footer) shrink-0 items-center justify-center gap-1 border-t border-(--ui-line-2) px-(--ui-space-3xl) ui-caption">
            Can’t find it?
            <Button variant="link" size="sm" className="h-auto px-0" onClick={() => choose()}>
              Create app
            </Button>
          </p>
        </DialogPanel>
      </Dialog>
      {create.dialog}
    </>
  )
}
