import { useState } from "react"
import type { ReferenceInfo } from "@ren/client"
import { Repositories } from "@ren/chat"
import { IconAlertCircle, IconPlus } from "@tabler/icons-react"
import { CommandEmpty, CommandGroup, CommandItem } from "@ren/ui/command"
import { toast } from "@ren/ui/sonner"
import { Picker } from "./picker.js"
import { errorMessage } from "../lib/errors.js"
import { GitHubMark } from "../icons/brands.js"
import { ChannelSetup } from "./channel-picker.js"
import { RouterContext } from "../lib/router-context.js"

export function RepositoryBranch({ branch }: Pick<Repositories.Parsed, "branch">) {
  return branch ? <span className="shrink-0 font-mono text-xs text-muted-foreground">{branch}</span> : null
}

type References = ReadonlyArray<ReferenceInfo>

export type RepositoryEditor = { saving: boolean; error: Error | null; onClose: () => void }

export const addRepositories =
  (save: (added: References) => Promise<unknown>, done: () => void) => async (added: References) => {
    await save(added)
    toast.success(added.length > 1 ? `${added.length} repositories added` : "Repository added")
    done()
  }

const connect = (
  <ChannelSetup provider="github">
    Paste the URL of a public GitHub repository, or connect GitHub to pick from your repositories.
  </ChannelSetup>
)

export function AddRepositoriesDialog(
  props: RepositoryEditor & { existing: References; onAdd: (added: References) => Promise<void> },
) {
  const listed = RouterContext.useRead((api) => api.repository.list, undefined)
  const [search, setSearch] = useState("")
  const [picked, setPicked] = useState<ReadonlyMap<string, Repositories.Picked>>(() => new Map())
  const known = Repositories.knownOf(props.existing)
  const repositories = Repositories.candidates(listed.data ?? [], known)
  const pasted = Repositories.parse(search)
  const add = () => props.onAdd(Repositories.referencesOf(picked, props.existing))
  const empty = () => {
    if (listed.data && !listed.data.some((listing) => listing.installed)) return connect
    if (listed.isPending) return "Loading…"
    if (listed.error) return errorMessage(listed.error, "Could not list the repositories.")
    return repositories.length ? "No matching repositories" : "Every repository is already in this space"
  }
  const results = () => {
    if (pasted) {
      const problem = Repositories.problemOf(pasted, known)
      const select = () => {
        setPicked((current) => Repositories.paste(current, pasted, repositories))
        setSearch("")
      }
      return (
        <CommandGroup className="p-0" forceMount>
          <CommandItem forceMount value={search} disabled={problem !== undefined} onSelect={select}>
            {problem ? <IconAlertCircle /> : <IconPlus />}
            <span className="truncate">{problem ?? `Add ${Repositories.nameOf(pasted.repository)}`}</span>
            {problem ? null : <RepositoryBranch {...pasted} />}
          </CommandItem>
        </CommandGroup>
      )
    }
    const choices = Repositories.rows(repositories, picked).map(({ key, name, picked: item }) => ({
      id: key,
      item,
      value: name,
      name: item.parsed.repository,
      icon: <GitHubMark className="size-4 shrink-0" />,
      content: (
        <>
          <span className="truncate">{name}</span>
          <RepositoryBranch {...item.parsed} />
        </>
      ),
    }))
    const toggle = (row: (typeof choices)[number]) =>
      setPicked((current) => Repositories.toggle(current, row.id, row.item))
    return (
      <>
        <CommandEmpty>{empty()}</CommandEmpty>
        {choices.length > 0 ? <Picker.Group choices={choices} value={picked} onSelect={toggle} /> : null}
      </>
    )
  }
  return (
    <Picker.Dialog
      onClose={props.onClose}
      title="Add repositories"
      description={Repositories.copy}
      error={props.error && errorMessage(props.error)}
      pending={props.saving}
      disabled={!picked.size}
      onSubmit={() => void add().catch(() => undefined)}
      action={picked.size > 1 ? `Add ${picked.size} repositories` : "Add repository"}
    >
      <Picker.SearchList
        value={search}
        onValueChange={setSearch}
        placeholder="Search or paste https://github.com/owner/repo"
      >
        {results()}
      </Picker.SearchList>
    </Picker.Dialog>
  )
}
