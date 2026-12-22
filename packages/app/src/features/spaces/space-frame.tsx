import type { ComponentProps, ReactNode } from "react"
import type { SpaceInfo } from "@ren/client"
import { Search } from "@ren/schema/search"
import { IconPlus } from "@tabler/icons-react"
import { Link } from "@tanstack/react-router"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbSeparator } from "@ren/ui/breadcrumb"
import { cn } from "cn"
import { actionButton } from "../../components/action-form.js"
import { PageActions, PageTools } from "../../components/page.js"
import { ResourceTable } from "../../components/resource-table.js"
import { Picker } from "../../components/picker.js"
import { SpaceAvatar } from "../../components/resource-avatar.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { spaceLink } from "../../lib/navigation.js"

export function SpaceFrame(props: { name: string; view?: string | undefined; children: ReactNode }) {
  return (
    <div data-screen={props.name} data-view={props.view} className="contents">
      {props.children}
    </div>
  )
}

function Add(props: { label: string; onClick: () => void }) {
  return <PageActions>{actionButton(props.label, props.onClick, { icon: IconPlus, variant: "default" })}</PageActions>
}

function Empty(props: { className?: string; children: ReactNode }) {
  return (
    <p className={cn("rounded-xl border py-8 text-center text-sm text-muted-foreground", props.className)}>
      {props.children}
    </p>
  )
}

function Directory<T extends { id: string }>(
  props: Pick<ComponentProps<typeof ResourceTable<T>>, "rows" | "columns" | "onOpen" | "selection"> & {
    search: string
    fields: (item: T) => ReadonlyArray<string | undefined>
    add: string
    onAdd: (() => void) | undefined
    empty: string
  },
) {
  const filter = Picker.useFilter(props.rows, props.fields)
  return (
    <div className="flex flex-1 flex-col gap-4">
      <PageTools>
        <ToolbarSearch label={props.search} {...filter.input} />
      </PageTools>
      {props.onAdd ? <Add label={props.add} onClick={props.onAdd} /> : null}
      <ResourceTable
        fixed
        paged
        rows={filter.shown}
        {...(props.selection && { selection: props.selection })}
        empty={Search.empty(filter.input.value, props.empty)}
        onOpen={props.onOpen}
        columns={props.columns}
      />
    </div>
  )
}

function Crumb(props: { space: SpaceInfo }) {
  return (
    <Breadcrumb
      data-slot="space-crumb"
      className="-order-1 flex-initial [&_[data-slot=avatar]]:size-(--ui-icon) [&_[data-slot=avatar]]:rounded-(--ui-space-xs)"
    >
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink className="min-w-0" title={props.space.name} render={<Link {...spaceLink(props.space.id)} />}>
            <SpaceAvatar space={props.space} inline className="size-4 shrink-0 rounded-sm" />
            <span className="truncate max-sm:sr-only">{props.space.name}</span>
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
      </BreadcrumbList>
    </Breadcrumb>
  )
}

SpaceFrame.Tools = PageTools
SpaceFrame.Add = Add
SpaceFrame.Empty = Empty
SpaceFrame.Directory = Directory
SpaceFrame.Crumb = Crumb
