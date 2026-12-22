import type { ReactNode } from "react"
import { Apps, type AppProfileInfo } from "@ren/client"
import { IconChevronDown } from "@tabler/icons-react"
import { Breadcrumb } from "./breadcrumb.js"
import { Button } from "@ren/ui/button"

import { AppIcon } from "./app-icon.js"
import { AccountList, AppSections, newAccount } from "./app-list.js"
import { SectionLoading } from "./page.js"

import type { CatalogApp } from "../lib/apps.js"
import { pageLayouts } from "../lib/page-layout.js"
import type { useProfileDialog } from "./profile-dialog.js"

export function AppDetailFrame(props: { name: string; children: ReactNode }) {
  return (
    <div data-screen="app" className="flex min-h-0 flex-1 flex-col">
      <header data-slot="page-bar">
        <Breadcrumb.Apps>{props.name}</Breadcrumb.Apps>
      </header>
      <div
        data-page-width="grid"
        data-page-grid={pageLayouts.apps.width}
        className="@container flex min-h-0 flex-1 scrollbar-thin [scrollbar-gutter:stable] overflow-y-auto overscroll-contain"
      >
        <div
          data-slot="page-body"
          className="mx-auto flex w-full min-w-0 flex-col gap-(--ui-space-4xl) pt-(--ui-space-6xl) pb-(--ui-detail-bottom) *:min-w-0"
        >
          {props.children}
        </div>
      </div>
    </div>
  )
}

const sampleMcp = {
  name: "Server",
  description: "Tools for this app",
  transport: { type: "remote", url: "https://example.com/mcp" },
  auth: { type: "none" },
} as const

const sampleApp: CatalogApp = {
  id: "app",
  slug: "app",
  name: "App",
  description: "Tools for your team’s work",
  icon: null,
  brandColor: null,
  source: "registry",
  ownerSpaceId: null,
  mcps: { server: sampleMcp, tools: sampleMcp },
  skills: {},
  dependsOn: [],
  listing: null,
}

export function AppDetailLayout(props: {
  app?: CatalogApp
  actions?: ReactNode
  loading: boolean
  profiles?: readonly AppProfileInfo[]
  profile?: ReturnType<typeof useProfileDialog>
  children?: ReactNode
}) {
  const header = props.app ?? { ...sampleApp, name: "App name" }
  const app = props.loading ? sampleApp : header
  const empty = Apps.isBundle(app) ? "Not in a space yet." : `Add an account to use ${app.name} in your spaces.`
  return (
    <AppDetailFrame name={props.app?.name ?? "App"}>
      <SectionLoading resource="app" loading={!props.app}>
        <header className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-4">
          <AppIcon
            {...header}
            className="size-16 rounded-2xl ui-flat outline-1 -outline-offset-1 outline-(--c-image-outline) @max-md:size-12 @max-md:rounded-xl"
          />
          <div className="flex min-w-0 flex-col @max-md:col-span-2">
            <h1 className="ui-heading font-medium wrap-anywhere text-foreground">{header.name}</h1>
            <p className="mt-(--ui-space-xs) ui-text-regular text-pretty wrap-anywhere ui-ink-muted">
              {header.description}
            </p>
          </div>
          <div className="flex min-h-8 items-center gap-(--ui-space-sm) @max-md:col-span-full @max-md:flex-wrap">
            {props.actions ?? (
              <Button>
                Add to space
                <IconChevronDown />
              </Button>
            )}
          </div>
        </header>
      </SectionLoading>
      <SectionLoading resource="app details" loading={props.loading}>
        <div data-slot="app-sections" className="flex flex-col gap-8">
          {props.loading ? (
            <p className="text-sm/6 text-muted-foreground">What this app does and how to set it up.</p>
          ) : (
            props.children
          )}
          <AccountList
            title="Accounts"
            app={app}
            actions={newAccount(() => props.profile?.create(app.id), "outline")}
            profiles={props.loading ? [] : (props.profiles ?? [])}
            empty={props.loading ? "No accounts yet" : empty}
            onOpen={(each) => props.profile?.edit(each)}
          />
          <AppSections app={app} />
        </div>
      </SectionLoading>
    </AppDetailFrame>
  )
}

export function AppDetailSample() {
  return <AppDetailLayout loading />
}
