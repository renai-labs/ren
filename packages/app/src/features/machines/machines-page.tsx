import { useState, type ReactNode } from "react"
import type { MachineProviderInfo, MachineTemplateInfo, MachineTemplateNetworking } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { IconArchive, IconPencil, IconPlayerStopFilled, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { Checkbox } from "@ren/ui/checkbox"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@ren/ui/dialog"
import { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { Switch } from "@ren/ui/switch"
import { Textarea } from "@ren/ui/textarea"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page, Row, Rows, RowsSample, Section } from "../../components/page.js"
import { RowMenu } from "../../components/row-menu.js"
import { Choice } from "../../components/settings-shared.js"
import { StatusBadge, type StatusTone } from "../../components/status-badge.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { errorMessage } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { Search } from "@ren/schema/search"
import { RouterContext } from "../../lib/router-context.js"
import { Machines } from "../../lib/machines.js"
import { ConfigFields } from "./config-fields.js"
import { type Draft, MachineForm } from "./machine-form.js"

const refreshEvery = 5000

const statusOf: Record<MachineTemplateInfo["buildStatus"], { tone: StatusTone; label: string }> = {
  queued: { tone: "neutral", label: "Waiting to build" },
  building: { tone: "warn", label: "Building" },
  ready: { tone: "ok", label: "Ready" },
  failed: { tone: "error", label: "Build failed" },
}

function NetworkingFields(props: {
  value: MachineTemplateNetworking
  provider: MachineProviderInfo | undefined
  disabled: boolean
  onChange: (next: MachineTemplateNetworking) => void
}) {
  const limited = props.value.type === "limited" ? props.value : undefined
  const canLimitHosts = props.provider?.canLimitHosts ?? false
  return (
    <FieldGroup className="gap-3">
      <Field orientation="horizontal" data-disabled={!canLimitHosts || undefined}>
        <FieldContent>
          <FieldLabel htmlFor="networking-limited">Limit hosts</FieldLabel>
          <FieldDescription>
            {canLimitHosts ? "Off: the machine reaches any host." : "This provider can’t limit hosts."}
          </FieldDescription>
        </FieldContent>
        <Switch
          id="networking-limited"
          checked={Boolean(limited)}
          disabled={props.disabled || !canLimitHosts}
          onCheckedChange={(on) =>
            props.onChange(
              on
                ? { type: "limited", allowPackageManagers: true, allowMcpServers: true, allowedHosts: [] }
                : MachineForm.unrestricted,
            )
          }
        />
      </Field>
      {limited ? (
        <>
          <Field>
            <FieldLabel htmlFor="networking-hosts">Allowed hosts</FieldLabel>
            <Textarea
              id="networking-hosts"
              value={limited.allowedHosts.join("\n")}
              disabled={props.disabled}
              onChange={(event) => props.onChange({ ...limited, allowedHosts: event.currentTarget.value.split("\n") })}
              placeholder={"api.example.com\n*.github.com"}
              className="min-h-16 font-mono text-xs"
            />
            <FieldDescription>One per line. Hosts of the space’s secrets are always allowed.</FieldDescription>
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="networking-package-managers"
              checked={limited.allowPackageManagers}
              disabled={props.disabled}
              onCheckedChange={(checked) => props.onChange({ ...limited, allowPackageManagers: checked })}
            />
            <FieldLabel htmlFor="networking-package-managers">Allow package managers</FieldLabel>
          </Field>
          <Field orientation="horizontal">
            <Checkbox
              id="networking-mcp"
              checked={limited.allowMcpServers}
              disabled={props.disabled}
              onCheckedChange={(checked) => props.onChange({ ...limited, allowMcpServers: checked })}
            />
            <FieldLabel htmlFor="networking-mcp">Allow the space’s MCP servers</FieldLabel>
          </Field>
        </>
      ) : null}
    </FieldGroup>
  )
}

function TemplateDialog(props: {
  template?: MachineTemplateInfo | undefined
  providers: ReadonlyArray<MachineProviderInfo>
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { api } = RouterContext.useRouterContext()
  const create = useMutation(api["machine-template"].create.mutationOptions())
  const update = useMutation(api["machine-template"].update.mutationOptions())
  const [draft, setDraft] = useState<Draft>(() => MachineForm.draftOf(props.template, props.providers))
  const preview = useMutation(api.machineTemplatePreview.update.mutationOptions())
  const [error, setError] = useState("")
  const [replaced, setReplaced] = useState(0)
  const provider = props.providers.find((each) => each.id === draft.provider)
  const pending = create.isPending || update.isPending || preview.isPending
  const networking = MachineForm.cleanedNetworking(draft.networking)
  const config = MachineForm.cleaned(draft.config)
  const save = () =>
    props.template
      ? update.mutateAsync({
          id: props.template.id,
          name: draft.name,
          config,
          sessionsPerMachine: draft.sessionsPerMachine,
          networking,
        })
      : create.mutateAsync({
          name: draft.name,
          provider: draft.provider,
          config,
          sessionsPerMachine: draft.sessionsPerMachine,
          networking,
        })
  const finish = () =>
    save().then(
      () => {
        toast.success(props.template ? "Machine saved" : "Machine created")
        props.onOpenChange(false)
      },
      (failure: unknown) => setError(errorMessage(failure)),
    )
  const submit = async () => {
    setError("")
    if (!props.template) return finish()
    return preview.mutateAsync({ id: props.template.id, config }).then(
      (found) => (found.replaced > 0 ? setReplaced(found.replaced) : finish()),
      (failure: unknown) => setError(errorMessage(failure)),
    )
  }
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto overscroll-contain sm:max-w-lg">
        <ConfirmDialog
          open={replaced > 0}
          onOpenChange={(open) => {
            if (!open) setReplaced(0)
          }}
          confirmation={{
            title: `Save ${draft.name}`,
            description: `${replaced === 1 ? "1 running copy is" : `${replaced} running copies are`} replaced at the next use. Files there that aren’t on GitHub are deleted.`,
            action: "Save machine",
          }}
          onConfirm={finish}
        />
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault()
            void submit()
          }}
        >
          <DialogHeader>
            <DialogTitle>{props.template ? "Edit machine" : "Create machine"}</DialogTitle>
            <DialogDescription>Packages, size and network for a space’s brain or tools.</DialogDescription>
          </DialogHeader>
          <FieldGroup className="gap-4">
            <Field>
              <FieldLabel htmlFor="environment-name">Name</FieldLabel>
              <Input
                id="environment-name"
                required
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.currentTarget.value })}
                placeholder="Media tools"
              />
            </Field>
            {props.template ? null : (
              <Field>
                <FieldLabel>Provider</FieldLabel>
                <Choice
                  label="Provider"
                  options={props.providers.map((each) => ({ value: each.id, label: each.title }))}
                  value={draft.provider}
                  onChange={(chosen) =>
                    setDraft({ ...draft, provider: chosen, config: {}, networking: MachineForm.unrestricted })
                  }
                  className="w-full"
                />
                {provider ? <FieldDescription>{provider.description}</FieldDescription> : null}
              </Field>
            )}
            {provider ? (
              <ConfigFields
                document={provider.configSchema}
                value={draft.config}
                disabled={pending}
                onChange={(config) => setDraft({ ...draft, config })}
              />
            ) : null}
            <NetworkingFields
              value={draft.networking}
              provider={provider}
              disabled={pending}
              onChange={(next) => setDraft({ ...draft, networking: next })}
            />
            <Field>
              <FieldLabel htmlFor="environment-sessions">Chats per machine</FieldLabel>
              <Input
                id="environment-sessions"
                type="number"
                min={1}
                max={100}
                value={draft.sessionsPerMachine}
                onChange={(event) =>
                  // ast-grep-ignore: no-number-or-default -- The field's minimum is 1, so an empty field and 0 both mean 1.
                  setDraft({ ...draft, sessionsPerMachine: Number(event.currentTarget.value) || 1 })
                }
              />
              <FieldDescription>
                Only for Ren cloud devices. When one is full, the next chat gets another copy. Devices have no limit.
              </FieldDescription>
            </Field>
            {error ? <FieldError className="whitespace-pre-wrap">{error}</FieldError> : null}
          </FieldGroup>
          <DialogFooter>
            <DialogClose render={<Button variant="ghost" />}>Cancel</DialogClose>
            <Button type="submit" disabled={pending || !provider}>
              {pending ? <Spinner data-icon="inline-start" /> : null}
              {props.template ? "Save machine" : "Create machine"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function BuildError(props: { template: MachineTemplateInfo }) {
  const { api } = RouterContext.useRouterContext()
  const retry = useMutation(api["machine-template"].retryBuild.mutationOptions())
  if (!props.template.buildError) return null
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={retry.isPending}
        onClick={() =>
          retry.mutate(
            { id: props.template.id },
            {
              onError: (failure) =>
                toast.error("Couldn’t retry the build", { description: errorMessage(failure), duration: Infinity }),
            },
          )
        }
      >
        {retry.isPending ? <Spinner data-icon="inline-start" /> : null}
        Retry build
      </Button>
      <Dialog>
        <DialogTrigger render={<Button variant="ghost" size="sm" />}>Details</DialogTrigger>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Build failed</DialogTitle>
            <DialogDescription>{props.template.name}</DialogDescription>
          </DialogHeader>
          <CodeBlock variant="destructive" size="sm">
            <CodeBlockContent wrap className="max-h-80">
              {props.template.buildError}
            </CodeBlockContent>
          </CodeBlock>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>Close</DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

// oxlint-disable-next-line ren/no-comments -- A change of a machine reaches a space's brains when they wake. This shuts down every space that uses the machine, so all of them apply it now, and names each space that it could not shut down.
function ShutdownSpacesDialog(props: {
  template: MachineTemplateInfo
  spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>
  onOpenChange: (open: boolean) => void
}) {
  const { api } = RouterContext.useRouterContext()
  const shutdown = useMutation(api.space.shutdown.mutationOptions())
  const [pending, setPending] = useState(false)
  const spaces = props.spaces
  const confirm = async () => {
    setPending(true)
    const failed = (
      await Promise.all(
        spaces.map((space) =>
          shutdown.mutateAsync({ id: space.id }).then(
            () => [],
            (failure: unknown) => [`${space.name}: ${errorMessage(failure)}`],
          ),
        ),
      )
    ).flat()
    setPending(false)
    props.onOpenChange(false)
    if (failed.length > 0)
      toast.error("Couldn’t shut down some spaces", { description: failed.join(" "), duration: Infinity })
    else toast.success(`Shutting down ${spaces.length === 1 ? "1 space" : `${spaces.length} spaces`}`)
  }
  return (
    <Dialog open onOpenChange={(open) => (pending ? undefined : props.onOpenChange(open))}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{`Shut down the spaces of ${props.template.name}`}</DialogTitle>
          <DialogDescription>
            All work in these spaces stops. The files on their machines are deleted, and chat changes that were not
            saved may be lost.
          </DialogDescription>
        </DialogHeader>
        {spaces.length === 0 ? <p className="text-sm text-muted-foreground">No space uses this machine.</p> : null}
        {spaces.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm">
            {spaces.map((space) => (
              <li key={space.id}>{space.name}</li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />} disabled={pending}>
            Cancel
          </DialogClose>
          <Button variant="destructive" disabled={pending || spaces.length === 0} onClick={() => void confirm()}>
            {pending ? <Spinner data-icon="inline-start" /> : null}
            Shut down spaces
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function MachinesSettingsPage(props: { children: ReactNode }) {
  const { api, auth, client } = RouterContext.useRouterContext()
  const admin = useQuery(canAdministerOptions(auth)).data === true
  const providers = useQuery(api.machineProvider.list.queryOptions())
  const templates = useQuery({
    ...Machines.options(client),
    refetchInterval: (query) =>
      query.state.data?.some((each) => each.buildStatus === "queued" || each.buildStatus === "building")
        ? refreshEvery
        : false,
  })
  const archive = useMutation(api["machine-template"].archive.mutationOptions())
  const [editing, setEditing] = useState<{ readonly template: MachineTemplateInfo | undefined }>()
  const affected = useMutation(api["machine-template"].affectedSpaces.mutationOptions())
  const [shuttingDown, setShuttingDown] = useState<{
    readonly template: MachineTemplateInfo
    readonly spaces: ReadonlyArray<{ readonly id: string; readonly name: string }>
  }>()
  const providerList = providers.data ?? []
  const titleOf = (id: string) => providerList.find((each) => each.id === id)?.title ?? id
  const [query, setQuery] = useState("")
  const shown = (templates.data ?? []).filter((template) =>
    Search.matches(query, template.name, titleOf(template.provider)),
  )
  const createButton = admin ? (
    <Button onClick={() => setEditing({ template: undefined })} disabled={providerList.length === 0}>
      <IconPlus />
      Create machine
    </Button>
  ) : null
  return (
    <Page title="Machines" description="The devices where chats run their commands." loading={templates.isPending}>
      {props.children}
      <Section
        title="Ren cloud devices"
        description="Only admins can change these. When one is full, the next chat gets another copy."
        action={
          <div className="flex shrink-0 items-center gap-2">
            <ToolbarSearch label="Search machines" value={query} onChange={setQuery} />
            {createButton}
          </div>
        }
      >
        {templates.isPending ? <RowsSample count={3} /> : null}
        {!templates.isPending && shown.length === 0 ? (
          <EmptyState action={createButton}>{Search.empty(query, "No machines yet.")}</EmptyState>
        ) : null}
        {shown.length > 0 ? (
          <Rows>
            {shown.map((template) => (
              <Row
                key={template.id}
                title={template.name}
                badge={
                  <StatusBadge tone={statusOf[template.buildStatus].tone}>
                    {statusOf[template.buildStatus].label}
                  </StatusBadge>
                }
                description={[
                  titleOf(template.provider),
                  template.networking.type === "limited" ? "Only listed hosts" : "Any host",
                  `Up to ${plural(template.sessionsPerMachine, "chat")} per machine`,
                ].join(" · ")}
              >
                {admin ? <BuildError template={template} /> : null}
                <RowMenu
                  label={`Actions for ${template.name}`}
                  items={
                    !admin
                      ? []
                      : [
                          { label: "Edit", icon: IconPencil, onSelect: () => setEditing({ template }) },
                          {
                            label: "Shut down spaces",
                            icon: IconPlayerStopFilled,
                            onSelect: () =>
                              affected.mutateAsync(
                                { id: template.id },
                                {
                                  onSuccess: (found) => setShuttingDown({ template, spaces: found.spaces }),
                                  onError: (failure) =>
                                    toast.error("Couldn’t list the spaces of the machine", {
                                      description: errorMessage(failure),
                                    }),
                                },
                              ),
                          },
                          {
                            label: "Archive",
                            icon: IconArchive,
                            onSelect: () =>
                              archive.mutateAsync(
                                { id: template.id },
                                {
                                  onError: (failure) =>
                                    toast.error("Couldn’t archive the machine", { description: errorMessage(failure) }),
                                },
                              ),
                            confirm: {
                              title: `Archive ${template.name}`,
                              description: "Its running copies and their files are deleted.",
                              action: "Archive machine",
                            },
                          },
                        ]
                  }
                />
              </Row>
            ))}
          </Rows>
        ) : null}
      </Section>
      {shuttingDown ? (
        <ShutdownSpacesDialog
          key={shuttingDown.template.id}
          template={shuttingDown.template}
          spaces={shuttingDown.spaces}
          onOpenChange={(open) => {
            if (!open) setShuttingDown(undefined)
          }}
        />
      ) : null}
      {editing ? (
        <TemplateDialog
          key={editing.template?.id ?? "new"}
          template={editing.template}
          providers={providerList}
          open
          onOpenChange={(open) => {
            if (!open) setEditing(undefined)
          }}
        />
      ) : null}
    </Page>
  )
}
