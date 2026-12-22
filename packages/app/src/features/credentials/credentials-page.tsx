import type { AppProfileInfo } from "@ren/client"
import type { ReactNode } from "react"
import { getRouteApi } from "@tanstack/react-router"
import { AppsTable } from "../../components/apps-table.js"
import { useCredentialList } from "../../components/credentials-table.js"
import { NextPage } from "../../components/load-more.js"
import { Page, PageActions, ViewTabs, TableLoading } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"
import { useAccountSheet } from "../../components/profile-dialog.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { useAppList } from "../../lib/use-app.js"
import { useAppProfiles } from "../../lib/use-app-profiles.js"
import { useMe } from "../../lib/use-me.js"
import { useMembers } from "../../lib/use-members.js"
import { pageSize } from "../../lib/pagination.js"
import { Search } from "@ren/schema/search"
import { usedIn } from "../../lib/apps.js"

const route = getRouteApi("/_authed/_shell/settings/credentials")

function CredentialsPage(props: { total?: number; actions?: ReactNode; children: ReactNode }) {
  const navigate = route.useNavigate()
  const tabs = (
    <ViewTabs
      value={props.total === undefined ? "apps" : "keys"}
      items={{ apps: "Apps", keys: ["Secrets", props.total] }}
      onChange={(tab) => void navigate({ search: { tab } })}
    />
  )
  return (
    <Page {...settingsPages.credentials} tabs={tabs} actions={props.actions}>
      {props.children}
    </Page>
  )
}

export function CredentialsSettingsPage() {
  return route.useSearch({ select: (search) => search.tab }) === "keys" ? <CredentialKeys /> : <OrgApps />
}

function CredentialKeys() {
  const list = useCredentialList()
  const actions = (
    <>
      {list.search}
      {list.add()}
    </>
  )
  return (
    <CredentialsPage total={list.total} actions={actions}>
      {list.table}
    </CredentialsPage>
  )
}

function OrgApps() {
  const account = useAccountSheet(route.useSearch({ select: (search) => search.app }))
  const { list, apps: used } = useAppList({ connected: true }, pageSize)
  const ids = used.map((each) => each.id)
  const profiles = useAppProfiles(account.id ? [...ids, account.id] : ids)
  const me = useMe().user.id
  const member = useMembers().member
  const loading = list.isPending || profiles.pending
  const { query, toolbar } = useToolbarSearch("Search apps")
  const ownerNote = (profile: AppProfileInfo) => {
    const owner = profile.kind === "private" ? profile.userId : profile.createdBy
    if (owner === null || owner === me) return null
    const name = member(owner)?.name
    if (!name) return "Owner left the organization"
    return profile.kind === "private" ? `Only ${name} can use it` : null
  }
  return (
    <CredentialsPage>
      <PageActions>{toolbar}</PageActions>
      <TableLoading resource="apps" pending={loading} columns={["App", "Used in", "Status", ""]}>
        <AppsTable
          rows={used
            .map((each) => ({ app: each, profiles: profiles.of(each.id), usedIn: usedIn(profiles.of(each.id)) }))
            .filter((row) => Search.matches(query, row.app.name, row.app.description, row.usedIn))}
          empty={Search.empty(query, "No apps. Add one to a space from Apps.")}
          {...account.actions}
        />
      </TableLoading>
      <NextPage list={list} />
      {account.sheet(account.id ? profiles.of(account.id) : [], ownerNote)}
    </CredentialsPage>
  )
}
