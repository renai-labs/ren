import { useState } from "react"
import { useSpaceDefaults } from "../../lib/use-settings.js"
import { IconPlus } from "@tabler/icons-react"
import { Repositories } from "@ren/chat"
import { SpaceRepositories } from "@ren/client/react"
import { addRepositories, AddRepositoriesDialog } from "../../components/add-repositories-dialog.js"
import { Destination } from "../../components/working-in.js"
import { GitHubMark } from "../../icons/brands.js"
import { RouterContext } from "../../lib/router-context.js"

export function RepositoriesDialog(props: { spaceId: string; onClose: () => void }) {
  const space = SpaceRepositories.useReferences(RouterContext.useRouterContext().api, props.spaceId)
  if (space.pending) return null
  const onAdd = addRepositories(space.add, props.onClose)
  return <AddRepositoriesDialog {...space} existing={space.references} onAdd={onAdd} onClose={props.onClose} />
}

export function RepositoriesPicker(props: { spaceId: string | undefined; disabled?: boolean | undefined }) {
  const { platform } = RouterContext.useRouterContext()
  const settings = useSpaceDefaults(props.spaceId)
  const references = settings.data?.settings.references ?? []
  const [adding, setAdding] = useState(false)
  const first = references.at(0)
  if (!props.spaceId || !first) return null
  const items = references.map((ref) => ({
    id: `repository:${ref.alias}`,
    name: Repositories.nameOf(ref.repository),
    keywords: [ref.alias],
    group: "In this space",
    icon: <GitHubMark />,
    detail: ref.branch,
    pick: () => platform.openExternal(ref.repository),
  }))
  const action = {
    id: "add",
    name: "Add repository",
    group: "",
    icon: <IconPlus />,
    content: <span className="text-muted-foreground">Add repository</span>,
    pick: () => setAdding(true),
  }
  const aliases = references.map((ref) => ref.alias).join(", ")
  return (
    <>
      <span aria-hidden className="text-muted-foreground">
        ·
      </span>
      <Destination
        title="Repositories"
        noun="repositories"
        items={items}
        action={settings.data?.canUpdate ? action : undefined}
        disabled={props.disabled}
        label={`Repositories: ${aliases}`}
      >
        <GitHubMark className="size-4" />
        <span className="max-w-40 truncate text-foreground">{Repositories.nameOf(first.repository)}</span>
        {references.length > 1 ? <span className="tabular-nums">+{references.length - 1}</span> : null}
      </Destination>
      {adding ? <RepositoriesDialog spaceId={props.spaceId} onClose={() => setAdding(false)} /> : null}
    </>
  )
}
