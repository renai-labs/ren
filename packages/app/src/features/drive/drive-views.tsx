import type { ReactNode } from "react"
import { Link } from "@tanstack/react-router"
import { Breadcrumb } from "../../components/breadcrumb.js"
import { DriveViews } from "../../components/file-table.js"
import { Page } from "../../components/page.js"
import { DriveSearch } from "../../lib/drive-search.js"
import { libraryPages } from "../../lib/page-layout.js"
import { useSpaces } from "../../lib/use-spaces.js"

export function DriveFrame(props: {
  page: DriveSearch.View
  scope: ReturnType<typeof DriveSearch.useScope>
  children: ReactNode
}) {
  const spaces = useSpaces()
  const scope = props.scope
  const space = scope.home.kind === "org" ? scope.space : undefined
  const crumbs = (
    <Breadcrumb.Path
      root="Drive"
      folder={scope.folder}
      last={scope.home.kind === "space" && props.page === "artifacts" ? "Artifacts" : undefined}
      space={space === undefined ? undefined : { id: space, name: spaces.spaceName(space) }}
      link={(search, anchor) => <Link {...DriveSearch.destination("files", scope.home, search)} {...anchor} />}
    />
  )
  if (scope.home.kind === "space")
    return (
      <>
        {crumbs}
        {props.children}
      </>
    )
  return (
    <div data-screen={props.page === "files" ? "drive" : "drive-artifacts"} className="contents">
      <Page
        {...libraryPages.drive}
        leading={scope.folder || scope.space ? crumbs : undefined}
        tabs={<DriveViews page={props.page} space={scope.space} />}
      >
        {props.children}
      </Page>
    </div>
  )
}
