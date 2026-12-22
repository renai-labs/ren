import { useState, type ReactNode } from "react"
import type { CredentialInfo as Key, CredentialMoveInput, RenInferenceKey } from "@ren/client"
import { Debounce } from "@ren/client/react"
import { Credential } from "@ren/schema/credential"
import { Search } from "@ren/schema/search"
import { useInfiniteQuery } from "@tanstack/react-query"
import {
  IconApps,
  IconArrowsExchange,
  IconBuilding,
  IconChevronDown,
  IconChevronRight,
  IconCopy,
  IconCube,
  IconKey,
  IconPlus,
  IconRefresh,
  IconTrash,
  IconUser,
} from "@tabler/icons-react"
import { cn } from "cn"
import { Button } from "@ren/ui/button"
import { Field, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@ren/ui/sheet"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { formatDate } from "@ren/ui/time"
import { canCopy, canRotate, hostsLabel, ownerLabel } from "../lib/apps.js"
import { errorMessage, feedback } from "../lib/errors.js"
import { Loader } from "../lib/loader.js"
import { Pages } from "../lib/pages.js"
import { RouterContext } from "../lib/router-context.js"
import { useMe } from "../lib/use-me.js"
import { useSpaces } from "../lib/use-spaces.js"
import { ActionForm, InputField, SubmitButton, useSubmission, type ReadField } from "./action-form.js"
import { ConfirmButton } from "./confirm-dialog.js"
import { OpenForm } from "./form-dialog-content.js"
import { NextPage } from "./load-more.js"
import { SelectField } from "./option-select.js"
import { TableLoading } from "./page.js"
import { resourcePages, ResourceTable } from "./resource-table.js"
import { RowMenu, type RowMenuItem } from "./row-menu.js"
import { useSettingsDraft } from "./settings-shared.js"
import { StatusBadge } from "./status-badge.js"
import { useToolbarSearch } from "./toolbar-search.js"

type Space = { id: string; name: string }
type Access = { owners: { value: string; label: string }[]; userId: string }
const spaceOwner = (space: Space) => ({ value: `space:${space.id}`, label: space.name })

const ownerInput = (value: string, userId: string): CredentialMoveInput["owner"] => {
  if (value.startsWith("space:")) return { kind: "space", spaceId: value.slice("space:".length) }
  return value === "person" ? { kind: "person", userId } : { kind: "org" }
}

const ownerValue = (owner: Key["owner"], userId: string) => {
  if (owner.kind === "space") return `space:${owner.spaceId}`
  if (owner.kind === "person" && owner.userId === userId) return "person"
  return owner.kind === "org" ? "org" : ""
}

function useOwners() {
  const userId = useMe().user.id
  const spaces = useSpaces().spaces
  const owners = [
    { value: "org", label: "Organization" },
    ...spaces.map(spaceOwner),
    { value: "person", label: "Only me" },
  ]
  return {
    access: (space?: Space) => ({ userId, owners: space ? [spaceOwner(space)] : owners }),
    label: (item: Key) => ownerLabel(item.owner, spaces, userId),
  }
}

function useOwnerField({ userId, owners }: Access, current?: Key["owner"]) {
  const initial = current ? ownerValue(current, userId) : (owners.at(0)?.value ?? "org")
  const [value, setValue] = useState(initial)
  return {
    owner: ownerInput(value, userId),
    changed: value !== "" && value !== initial,
    editable: owners.length > 1 && owners.some((option) => option.value === value),
    field: <SelectField label="Who can use it" items={owners} value={value} onChange={setValue} />,
  }
}

const envName = /^[A-Z_][A-Z0-9_]*$/u

const secretInput = { name: "value", type: "password", autoComplete: "off", label: "New secret" } as const

const secretValue = (read: ReadField) => ({ type: "key" as const, value: read(secretInput.name) })

function useDeleteSecret(failure: string, onDeleted?: () => void) {
  const remove = RouterContext.useAction((api) => api.credential.remove)
  return (key: Key) => ({
    label: "Delete",
    icon: IconTrash,
    confirm: {
      title: `Delete ${key.label}?`,
      description: `Chats that use ${key.label} lose it at once: their next request to ${key.hosts.includes(Credential.anyHost) ? "any website" : key.hosts.join(", ")} gets no secret.`,
      action: "Delete",
    },
    onSelect: () => remove.mutateAsync({ id: key.id }, feedback(`${key.label} deleted`, failure, onDeleted)),
  })
}

type AddSecret = { title: string; description: string }
type EditSecret = { credential: Key }

function SecretInputs({ credential: key }: { credential: Key | undefined }) {
  const required = key ? {} : { required: true, className: "font-mono" }
  const name = key
    ? { id: "key-name", label: "Display name", placeholder: key.label, defaultValue: key.name ?? "" }
    : { id: "credential-name", label: "Env name", placeholder: "STRIPE_API_KEY" }
  const hint = key
    ? "Shown in lists instead of the env name. Leave empty to use the env name."
    : "Chats see it as an env var that holds ren:<name>. It cannot change later."
  const secret = key
    ? {
        id: "key-value",
        placeholder: "Paste to replace the current secret",
        hint: "Leave empty to keep the current secret.",
      }
    : { id: "credential-key", label: "Secret", placeholder: "sk_live_…" }
  return (
    <>
      <InputField {...required} {...name} name="label" hint={hint} />
      {!key || canRotate(key) ? <InputField {...required} {...secretInput} {...secret} /> : null}
    </>
  )
}

function SecretForm(props: Access & (AddSecret | EditSecret) & { onClose: () => void }) {
  const { api } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const create = RouterContext.useAction((api) => api.credential.create, { gcTime: 0 })
  const rotate = RouterContext.useAction((api) => api.credential.rotate, { gcTime: 0 })
  const key = "credential" in props ? props.credential : undefined
  const access = useOwnerField(props, key?.owner)
  const remove = useDeleteSecret("Couldn’t delete the secret", props.onClose)
  const { draft, id, input, change } = useSettingsDraft(key ? "key" : "credential", () => ({
    any: key?.hosts.includes(Credential.anyHost) ?? false,
    hosts: key?.hosts.filter((host) => host !== Credential.anyHost).join(", ") ?? "",
  }))
  const validate = (label: string, hosts: string[]) => {
    if (!key && !envName.test(label))
      return "Use UPPER_SNAKE_CASE for the env name, starting with a letter or underscore."
    if (!hosts.length) return `Add at least one ${key ? "website" : "host"}, such as api.stripe.com.`
    return
  }
  const form = useSubmission(
    async (_: HTMLFormElement, read: ReadField) => {
      const label = read("label")
      const secret = secretValue(read)
      const hosts = draft.any ? [Credential.anyHost] : Credential.splitHosts(draft.hosts)
      const error = validate(label, hosts)
      if (error) return error
      const owner = access.owner
      if (key) {
        const id = key.id
        const name = label || null
        const hostsChanged = hosts.join(",") !== key.hosts.join(",")
        if (name !== key.name || hostsChanged)
          await write(api.credential.update, { id, name, ...(hostsChanged && { hosts }) })
        if (access.changed) await write(api.credential.move, { id, owner })
        if (secret.value) await rotate.mutateAsync({ id, value: secret })
      } else {
        await create.mutateAsync({ payload: { owner, label, hosts, value: secret } })
      }
      props.onClose()
      toast.success(key ? `${key.label} saved` : "Secret saved")
      return
    },
    (cause) => errorMessage(cause, key ? "Couldn’t save the secret. Try again." : undefined),
  )
  return (
    <ActionForm onSubmit={form.onSubmit}>
      <SheetHeader>
        {"title" in props ? (
          <>
            <SheetTitle>{props.title}</SheetTitle>
            <SheetDescription>{props.description}</SheetDescription>
          </>
        ) : (
          <SheetTitle className="flex items-center gap-2">
            <IconKey className="size-4.5 text-muted-foreground" />
            <span className="truncate">{props.credential.label}</span>
          </SheetTitle>
        )}
      </SheetHeader>
      <FieldGroup className="flex-1 gap-6 overflow-y-auto overscroll-contain px-4 pb-4">
        {key ? <KeyDetails credential={key} /> : null}
        <SecretInputs credential={key} />
        {access.editable ? access.field : null}
        <Field orientation="horizontal">
          <Switch id={id("any-host")} checked={draft.any} onCheckedChange={change("any")} />
          <FieldLabel htmlFor={id("any-host")}>Use on any website</FieldLabel>
        </Field>
        {draft.any ? null : (
          <InputField
            {...input("hosts")}
            label="Websites"
            name="hosts"
            required={!key}
            placeholder="api.stripe.com"
            hint={`Ren adds the secret only to requests to these hosts.${key ? " Separate them with commas." : ""}`}
          />
        )}
        <FieldError>{form.error}</FieldError>
      </FieldGroup>
      <SheetFooter className={key ? "flex-row" : undefined}>
        {key ? (
          <ConfirmButton
            variant="ghost"
            data-footer="start"
            data-tone="destructive"
            className="mr-auto text-destructive"
            confirmation={remove(key).confirm}
            onConfirm={remove(key).onSelect}
          >
            <IconTrash data-icon="inline-start" />
            Delete
          </ConfirmButton>
        ) : null}
        <SheetClose render={<Button type="button" variant="ghost" />}>Cancel</SheetClose>
        <SubmitButton pending={form.pending}>{key ? "Save" : "Save secret"}</SubmitButton>
      </SheetFooter>
    </ActionForm>
  )
}

function SecretSheet(props: { open: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <SheetContent // ast-grep-ignore: require-overlay-title -- SecretForm renders the SheetTitle
      >
        {props.children}
      </SheetContent>
    </Sheet>
  )
}

type KeyRow = Key | RenInferenceKey
const keyTitle = (key: KeyRow) => ("prefix" in key ? key.name : key.label)
const keyDetail = (key: KeyRow) =>
  "prefix" in key
    ? `${key.prefix}…`
    : [key.name && key.label, key.keyPreview && `…${key.keyPreview}`].filter(Boolean).join(" · ")

export const keyMenu = <Row extends KeyRow>(actions: (row: Row) => RowMenuItem[]) => ({
  width: "w-15",
  className: "relative z-10",
  cell: (row: Row) => <RowMenu label={`${keyTitle(row)} actions`} items={actions(row)} />,
})

export function KeyCell(props: { item: KeyRow; expanded?: boolean; onClick: () => void }) {
  const key = props.item
  const inference = "prefix" in key
  const title = keyTitle(key)
  const detail = keyDetail(key)
  return (
    <span className="flex min-w-0 items-center gap-3">
      {inference ? (
        <IconChevronRight
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform duration-150",
            props.expanded && "rotate-90",
          )}
        />
      ) : null}
      <IconKey className="size-4 shrink-0 text-muted-foreground" />
      <span className="flex min-w-0 flex-col">
        <Button
          variant="link"
          title={title}
          onClick={props.onClick}
          aria-expanded={props.expanded}
          aria-controls={inference ? `usage-${key.id}` : undefined}
          className={cn(
            "block h-auto max-w-full min-w-0 p-0 text-left font-normal text-foreground after:absolute after:inset-0 hover:no-underline focus-visible:ring-0 active:not-aria-[haspopup]:scale-none",
            inference && "truncate focus-visible:after:ring-3 focus-visible:after:ring-ring/50",
          )}
        >
          {inference ? title : <span className="block truncate">{key.name ?? title}</span>}
        </Button>
        {detail ? (
          <span className={cn("truncate text-xs text-muted-foreground", inference && "font-mono")}>{detail}</span>
        ) : null}
        {key.status === "reconnect" ? (
          <StatusBadge tone="error" className="mt-1 self-start">
            Reconnect
          </StatusBadge>
        ) : null}
      </span>
    </span>
  )
}

const typeLabels: Record<Key["type"], string> = {
  key: "API key",
  basic: "Username and password",
  oauth: "Sign-in",
  fields: "Fields",
  route: "Route",
  client_credentials: "Client credentials",
}

function KeyDetails({ credential }: EditSecret) {
  const detail = (label: string, value: string | undefined) =>
    value === undefined ? null : (
      <div className="flex items-center justify-between gap-4 text-sm">
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="min-w-0 truncate text-right">{value}</dd>
      </div>
    )
  return (
    <dl className="flex flex-col gap-2.5 border-b pb-6">
      {detail("Type", typeLabels[credential.type])}
      {credential.keyPreview ? detail("Ends in", `…${credential.keyPreview}`) : null}
      {credential.delivery === "delivered" ? detail("Delivery", "In the chat’s environment") : null}
      {detail("Account", credential.account?.name)}
      {detail("Created", formatDate(credential.createdAt))}
    </dl>
  )
}

function useSecrets(query: string, space?: Space) {
  const { client, queryClient } = RouterContext.useRouterContext()
  const needle = Debounce.useValue(query.trim(), 150)
  const search = query.trim() ? needle : ""
  const scope = space ? { owner: "space" as const, spaceId: space.id } : {}
  const list = useInfiniteQuery({
    ...Pages.credentials(client, { ...scope, ...(search && { search }) }),
    select: resourcePages<Key>,
    ...Loader.required,
  })
  const preview = list.isPending || search !== query.trim()
  const loaded = list.data?.items ?? []
  if (!preview) return { list, preview, items: loaded }
  const all = queryClient.getQueryData(Pages.credentials(client, scope).queryKey)
  const items = Pages.preview(
    all?.pages.flatMap((page) => page.items),
    loaded,
  ).filter((key) => Search.matches(query, key.name, key.label))
  return { list, preview, items }
}

export function useCredentialList(space?: Space) {
  const owners = useOwners()
  const [adding, setAdding] = useState(false)
  const add = { label: "Add secret", icon: IconPlus, onSelect: () => setAdding(true) }
  const { query, toolbar } = useToolbarSearch("Search secrets")
  const { list, preview, items } = useSecrets(query, space)
  return {
    items,
    total: preview ? items.length : (list.data?.total ?? 0),
    search: toolbar,
    owner: owners.label,
    add: (copy?: () => void) => {
      const trigger = (
        <Button {...(!copy && { onClick: add.onSelect })}>
          <add.icon />
          {add.label}
          {copy ? <IconChevronDown /> : null}
        </Button>
      )
      if (!copy) return trigger
      const choices = [add, { label: "Copy from a space", icon: IconCopy, onSelect: copy }]
      return <RowMenu label={add.label} menuClassName="w-48" trigger={trigger} items={choices} />
    },
    table: (
      <>
        <TableLoading
          resource="secrets"
          pending={preview && !items.length}
          columns={["Secret", "Hosts", "Owner", ""]}
          count={space ? 3 : undefined}
        >
          <CredentialsTable
            credentials={space ? items : items.filter((credential) => credential.owner.kind !== "profile")}
            empty={Search.empty(query, "No secrets")}
          />
        </TableLoading>
        {preview ? null : <NextPage list={list} />}
        <SecretSheet open={adding} onClose={() => setAdding(false)}>
          <SecretForm
            title={space ? "Add secret to this space" : "Add secret"}
            description={
              space
                ? "Every chat in this space can use it."
                : "Paste a secret, such as an API key or token. Ren keeps it encrypted and never shows it again."
            }
            {...owners.access(space)}
            onClose={() => setAdding(false)}
          />
        </SecretSheet>
      </>
    ),
  }
}

const actions = {
  rotate: {
    label: "Rotate",
    icon: IconRefresh,
    past: "rotated",
    description: "Paste the new secret. Chats use it from their next request.",
  },
  move: { label: "Move", icon: IconArrowsExchange, past: "moved", description: "Choose who can use it from now on." },
  copy: {
    label: "Copy",
    icon: IconCopy,
    past: "copied",
    description: "A copy is a separate pasted secret with its own owner.",
  },
}

type Editing = { kind: keyof typeof actions; credential: Key }

function SecretDialog(props: Editing & { onClose: () => void }) {
  const kind = props.kind
  const action = actions[kind]
  const key = props.credential
  const access = useOwnerField(useOwners().access())
  const rotate = RouterContext.useAction((api) => api.credential.rotate, { gcTime: 0 })
  const transfer = RouterContext.useAction((api) => api.credential[kind === "copy" ? "copy" : "move"])
  const result = feedback(`${key.label} ${action.past}`, `Could not ${kind} the secret`, props.onClose)
  return (
    <OpenForm
      onClose={props.onClose}
      dismissible
      title={`${action.label} ${key.label}`}
      description={action.description}
      submit={action.label}
      pending={rotate.isPending || transfer.isPending}
      onSubmit={(_, read) => {
        if (kind !== "rotate") return transfer.mutate({ id: key.id, owner: access.owner }, result)
        const secret = secretValue(read)
        if (secret.value) rotate.mutate({ id: key.id, value: secret }, result)
      }}
    >
      {kind === "rotate" ? <InputField {...secretInput} id="rotate-key" className="font-mono" /> : access.field}
    </OpenForm>
  )
}

const ownerIcons = { org: IconBuilding, space: IconCube, person: IconUser, profile: IconApps }

function CredentialsTable(props: { credentials: ReadonlyArray<Key>; empty: ReactNode }) {
  const owners = useOwners()
  const deletion = useDeleteSecret("Could not delete the secret")
  const [selected, setSelected] = useState<string | Editing>()
  const close = () => setSelected(undefined)
  const credential = props.credentials.find((key) => key.id === selected)
  const items = (credential: Key) => {
    const edit = (kind: Editing["kind"]) => ({ ...actions[kind], onSelect: () => setSelected({ kind, credential }) })
    return [
      ...(canRotate(credential) ? [edit("rotate")] : []),
      edit("move"),
      ...(canCopy(credential) ? [edit("copy")] : []),
      deletion(credential),
    ]
  }
  return (
    <ResourceTable
      fixed
      empty={props.empty}
      rows={props.credentials}
      selection={{ label: "secrets", name: keyTitle, copy: { "Copy names": keyTitle } }}
      tr={() => ({ className: "relative cursor-pointer" })}
      columns={{
        Secret: (credential) => <KeyCell item={credential} onClick={() => setSelected(credential.id)} />,
        Hosts: {
          width: "w-1/3",
          title: (credential) => credential.hosts.join(", "),
          cell: ({ hosts }) => (
            <span className="flex min-w-0 items-center gap-1.5 text-muted-foreground">
              <span className="truncate">{hostsLabel(hosts.slice(0, 1))}</span>
              {hosts.length > 1 && !hosts.includes(Credential.anyHost) ? (
                <span className="shrink-0 rounded-md bg-muted px-1.5 text-xs tabular-nums">+{hosts.length - 1}</span>
              ) : null}
            </span>
          ),
        },
        Owner: {
          width: "w-1/4",
          cell: (credential) => {
            const OwnerIcon = ownerIcons[credential.owner.kind]
            return (
              <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                <OwnerIcon className="size-4 shrink-0" />
                <span className="flex min-w-0 flex-col whitespace-normal">
                  <span className="wrap-break-word">{owners.label(credential)}</span>
                  {credential.account ? (
                    <span className="text-xs wrap-break-word text-muted-foreground">
                      {credential.account.name}’s account
                    </span>
                  ) : null}
                </span>
              </span>
            )
          },
        },
        "": keyMenu(items),
      }}
    >
      <SecretSheet open={Boolean(credential)} onClose={close}>
        {credential ? (
          <SecretForm key={credential.id} credential={credential} onClose={close} {...owners.access()} />
        ) : null}
      </SecretSheet>
      {typeof selected === "object" ? <SecretDialog {...selected} onClose={close} /> : null}
    </ResourceTable>
  )
}
