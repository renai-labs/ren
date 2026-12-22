import { useState } from "react"
import { useIsMutating, useMutation, useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import type { CredentialInfo, ReferenceInfo } from "@ren/client"
import { Repositories } from "@ren/chat"
import { Reference } from "@ren/schema/reference"
import { IconExternalLink, IconPencil, IconTrash } from "@tabler/icons-react"
import { Schema } from "effect"
import { Button } from "@ren/ui/button"
import { Dialog, DialogClose, DialogPanel, DialogFooter } from "@ren/ui/dialog"
import { FieldError, FieldGroup } from "@ren/ui/field"
import { toast } from "@ren/ui/sonner"
import { ActionButton, InputField, useFieldError } from "../../components/action-form.js"
import {
  addRepositories,
  AddRepositoriesDialog,
  RepositoryBranch,
  type RepositoryEditor,
} from "../../components/add-repositories-dialog.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { ChannelPicker, useMappingRemoval } from "../../components/channel-picker.js"
import { useCredentialList } from "../../components/credentials-table.js"
import { OpenForm } from "../../components/form-dialog-content.js"
import { PageActions, Row, Rows } from "../../components/page.js"
import { actionsColumn, RowName, textColumn } from "../../components/resource-table.js"
import { RowMenu } from "../../components/row-menu.js"
import { GitHubMark } from "../../icons/brands.js"
import { canCopy } from "../../lib/apps.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage, feedback, reportFailure } from "../../lib/errors.js"
import { Pages } from "../../lib/pages.js"
import { RouterContext } from "../../lib/router-context.js"
import { SpaceFrame } from "./space-frame.js"
import { useSpace } from "./use-space.js"

export function SpaceChannelsTab() {
  const { api, client } = RouterContext.useRouterContext()
  const space = useSpace()
  const mappings = useSuspenseQuery(Channels.mappingsOptions(client, { spaceId: space.id })).data
  const installs = useSuspenseQuery(Channels.installsOptions(api)).data.items
  const removal = useMappingRemoval()
  const [adding, setAdding] = useState(false)
  const canLink = space.membershipId !== null || space.canUpdate
  const label = (item: (typeof mappings)[number]) => Channels.label(item.provider, item.placeName)
  return (
    <>
      <SpaceFrame.Directory
        rows={mappings}
        selection={{ label: "channels", name: label, copy: { "Copy channel names": label } }}
        search="Search channels"
        fields={(item) => [label(item), Channels.byId[item.provider].title]}
        add="Add channel"
        onAdd={canLink ? () => setAdding(true) : undefined}
        empty="No channels yet. Link one so people can mention @Ren there."
        columns={{
          Channel: (item) => (
            <span className="flex min-w-0 items-center gap-2.5">
              <ChannelMark provider={item.provider} className="size-4 shrink-0" />
              <span className="truncate">{label(item)}</span>
            </span>
          ),
          Actions: canLink && {
            hidden: true,
            width: "w-15",
            cell: (item) => <RowMenu label={`${label(item)} actions`} items={[removal.fromSpace(item, space.name)]} />,
          },
        }}
      />
      {adding ? <ChannelPicker spaceId={space.id} installs={installs} onClose={() => setAdding(false)} /> : null}
    </>
  )
}

function CopySecret({ item, owner, spaceId }: { item: CredentialInfo; owner: string; spaceId: string }) {
  const { api } = RouterContext.useRouterContext()
  const mutationKey = [...api.credential.copy.mutationKey(), spaceId, item.id]
  const pending = useIsMutating({ mutationKey }) > 0
  const copy = useMutation({
    ...api.credential.copy.mutationOptions(),
    mutationKey,
    ...feedback(`${item.label} copied`, "Could not copy the secret"),
  })
  return (
    <Row title={item.name ?? item.label} description={item.name ? `${item.label} · ${owner}` : owner}>
      <ActionButton
        variant="outline"
        size="sm"
        pending={pending}
        onClick={() => copy.mutate({ id: item.id, owner: { kind: "space", spaceId } })}
      >
        Copy secret
      </ActionButton>
    </Row>
  )
}

export function SpaceCredentialsTab() {
  const { client } = RouterContext.useRouterContext()
  const space = useSpace()
  const list = useCredentialList(space)
  const [copying, setCopying] = useState(false)
  const others = useQuery(Pages.all(["credential", "all", "space"], client.credential.list, { owner: "space" }))
  const all = (others.data ?? []).filter((item) => item.owner.kind === "space")
  const local = new Set(
    [...all, ...list.items]
      .filter((item) => item.owner.kind === "space" && item.owner.spaceId === space.id)
      .map((item) => item.label),
  )
  const elsewhere = all.filter((credential) => canCopy(credential) && !local.has(credential.label))
  return (
    <div className="flex flex-1 flex-col gap-4">
      <SpaceFrame.Tools>{list.search}</SpaceFrame.Tools>
      <PageActions>{list.add(elsewhere.length ? () => setCopying(true) : undefined)}</PageActions>
      {list.table}
      <Dialog open={copying} onOpenChange={setCopying}>
        <DialogPanel
          title="Copy from a space"
          description="A copy is a separate pasted secret. Sign-ins cannot be copied; move them instead."
        >
          <Rows>
            {elsewhere.map((item) => (
              <CopySecret key={item.id} item={item} owner={list.owner(item)} spaceId={space.id} />
            ))}
          </Rows>
          <DialogFooter className="sm:justify-end">
            <DialogClose render={<Button variant="outline" />}>Done</DialogClose>
          </DialogFooter>
        </DialogPanel>
      </Dialog>
    </div>
  )
}

const repositoriesRoute = getRouteApi("/_authed/_shell/spaces/$spaceId/repositories")

export function SpaceRepositoriesTab() {
  const { api, platform } = RouterContext.useRouterContext()
  const idOrSlug = repositoriesRoute.useParams().spaceId
  const { id, settings, canUpdate } = useSuspenseQuery(api["space-settings"].get.queryOptions({ idOrSlug })).data
  const update = useMutation(api["space-settings"].update.mutationOptions())
  const [dialog, setDialog] = useState<"add" | ReferenceInfo>()
  const references = settings.references ?? []
  const save = (references: ReferenceInfo[]) => update.mutateAsync({ id, settings: { ...settings, references } })
  const open = (next?: "add" | ReferenceInfo) => {
    update.reset()
    setDialog(next)
  }
  const editor = { saving: update.isPending, error: update.error, onClose: () => open() }
  const done = () => setDialog(undefined)
  const replace = (previous: ReferenceInfo, next?: ReferenceInfo) =>
    save(references.flatMap((each) => (each.alias === previous.alias ? (next ?? []) : each)))
  const rows = references.map((item) => ({ id: item.alias, item, name: Repositories.nameOf(item.repository) }))
  type Row = (typeof rows)[number]
  const actions = ({ item, name }: Row) => {
    const visit = { label: "Open", icon: IconExternalLink, onSelect: () => platform.openExternal(item.repository) }
    const remove = () =>
      replace(item).then(() => toast.success(`${name} removed`), reportFailure("Could not remove the repository"))
    const confirm = { title: `Remove ${name}?`, description: "Chats in this space stop reading it.", action: "Remove" }
    const manage = [
      { label: "Edit", icon: IconPencil, onSelect: () => open(item) },
      { label: "Remove", icon: IconTrash, onSelect: remove, confirm },
    ]
    return <RowMenu label={`${name} actions`} items={canUpdate ? [visit, ...manage] : [visit]} />
  }
  return (
    <>
      <SpaceFrame.Directory
        rows={rows}
        search="Search repositories"
        selection={{
          label: "repositories",
          name: (row) => row.name,
          copy: { "Copy links": (row) => row.item.repository, "Copy aliases": (row) => row.item.alias },
          remove: {
            action: "Remove",
            allowed: () => canUpdate,
            description: "Chats in this space stop reading the selected repositories.",
            run: (chosen) => {
              const selected = new Set(chosen.map((row) => row.id))
              return save(references.filter((item) => !selected.has(item.alias))).then(
                () => toast.success("Repositories removed"),
                reportFailure("Could not remove the repositories"),
              )
            },
          },
        }}
        fields={({ item }) => [item.alias, item.repository, item.description, item.branch]}
        add="Add repositories"
        onAdd={canUpdate ? () => open("add") : undefined}
        empty="No repositories yet. Add one so Ren can read it."
        onOpen={canUpdate ? ({ item }) => open(item) : undefined}
        columns={{
          Repository: ({ item, name }) => (
            <span className="flex min-w-0 items-center gap-2.5">
              <GitHubMark className="size-4 shrink-0" />
              {canUpdate ? (
                <RowName name={name} title={item.repository} />
              ) : (
                <span className="truncate" title={item.repository}>
                  {name}
                </span>
              )}
              <RepositoryBranch {...item} />
            </span>
          ),
          Description: textColumn<Row>(({ item }) => item.description, "w-2/5"),
          "": actionsColumn(actions),
        }}
      />
      {dialog === "add" ? (
        <AddRepositoriesDialog
          {...editor}
          existing={references}
          onAdd={addRepositories((added) => save([...references, ...added]), done)}
        />
      ) : null}
      {dialog && dialog !== "add" ? (
        <EditRepositoryDialog {...editor} reference={dialog} onSave={(next) => replace(dialog, next).then(done)} />
      ) : null}
    </>
  )
}

const fields = [
  { name: "alias", label: "Alias", required: true },
  { name: "branch", label: "Branch", placeholder: "Default branch", className: "font-mono" },
  { name: "description", label: "Description", required: true, placeholder: "Product docs and style guide" },
] as const

function EditRepositoryDialog(
  props: RepositoryEditor & { reference: ReferenceInfo; onSave: (next: ReferenceInfo) => Promise<void> },
) {
  const validation = useFieldError()
  return (
    <OpenForm
      onClose={props.onClose}
      title={<>Edit {Repositories.nameOf(props.reference.repository)}</>}
      description={Repositories.copy}
      submit="Save"
      pending={props.saving}
      cancel="outline"
      onSubmit={(form, read) => {
        const alias = read("alias")
        const branch = read("branch")
        if (!Schema.is(Reference.Alias)(alias))
          return validation.reject(
            form,
            "repository-alias",
            "An alias has no slash, backslash, space, backtick or comma.",
          )
        if (branch && !Schema.is(Reference.Branch)(branch))
          return validation.reject(form, "repository-branch", "Use a valid git branch name.")
        validation.clear()
        const next = Repositories.infoOf({ ...props.reference, alias, branch, description: read("description") })
        void props.onSave(next).catch(() => undefined)
      }}
    >
      <FieldGroup className="gap-4">
        {fields.map((field) => (
          <InputField
            key={field.name}
            {...field}
            {...validation.input(`repository-${field.name}`)}
            defaultValue={props.reference[field.name] ?? ""}
          />
        ))}
      </FieldGroup>
      {props.error ? <FieldError>{errorMessage(props.error)}</FieldError> : null}
    </OpenForm>
  )
}
