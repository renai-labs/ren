import { type ComponentProps, type ReactNode, useState } from "react"
import type {
  EnvironmentProviderInfo,
  EnvironmentTemplateAffectedSpaces,
  EnvironmentTemplateInfo,
  EnvironmentTemplateNetworking,
  JsonValue,
} from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Record, String } from "effect"
import { IconArchive, IconPencil, IconPlayerStopFilled, IconPlus } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { Checkbox } from "@ren/ui/checkbox"
import { Dialog, DialogFooter, DialogPanel, DialogTrigger } from "@ren/ui/dialog"
import {
  Field,
  FieldSummary,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@ren/ui/field"
import { toast } from "@ren/ui/sonner"
import { Switch } from "@ren/ui/switch"
import { MachineTemplate } from "@ren/schema/machine-template"
import { Search } from "@ren/schema/search"
import { OpenForm } from "../../components/form-dialog-content.js"
import { useConfirmation } from "../../components/confirm-dialog.js"
import { ActionButton, InputField, TextareaField } from "../../components/action-form.js"
import { EmptyState } from "../../components/empty-state.js"
import { Page, Row, Rows, RowsSample } from "../../components/page.js"
import { settingsPages } from "../../lib/page-layout.js"
import { RowMenu } from "../../components/row-menu.js"
import { StatusBadge } from "../../components/status-badge.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { errorMessage, reportFailure } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { RouterContext } from "../../lib/router-context.js"
import { Machines } from "../../lib/machines.js"
import { type Config, EnvironmentForm } from "./environment-form.js"
import { Choice, useSettingsDraft } from "../../components/settings-shared.js"

const networkOptions = [
  ["allowPackageManagers", "networking-package-managers", "Allow package managers"],
  ["allowMcpServers", "networking-mcp", "Allow the space’s MCP servers"],
] as const

const statusOf = {
  queued: <StatusBadge tone="neutral">Waiting to build</StatusBadge>,
  building: <StatusBadge tone="warn">Building</StatusBadge>,
  ready: <StatusBadge tone="ok">Ready</StatusBadge>,
  failed: <StatusBadge tone="error">Build failed</StatusBadge>,
}

const defaultLimits: EnvironmentTemplateNetworking = {
  type: "limited",
  allowPackageManagers: true,
  allowMcpServers: true,
  allowedHosts: [],
}

function NetworkingFields(
  props: Binding<EnvironmentTemplateNetworking> & { provider: EnvironmentProviderInfo | undefined },
) {
  const { value, disabled, onChange, provider } = props
  const limited = value.type === "limited" ? value : undefined
  const canLimitHosts = provider?.canLimitHosts
  const limit = {
    id: "networking-limited",
    disabled: disabled || !canLimitHosts,
    checked: Boolean(limited),
    onCheckedChange: (on: boolean) => onChange(on ? defaultLimits : EnvironmentForm.unrestricted),
  }
  return (
    <FieldGroup className="gap-3">
      <Field orientation="horizontal" data-disabled={!canLimitHosts || undefined}>
        <FieldSummary
          htmlFor={limit.id}
          label="Limit hosts"
          description={canLimitHosts ? "Off: the machine reaches any host." : "This provider can’t limit hosts."}
        />
        <Switch {...limit} />
      </Field>
      {limited ? (
        <>
          <ConfigField
            id="networking-hosts"
            label="Allowed hosts"
            disabled={disabled}
            placeholder={"api.example.com\n*.github.com"}
            value={limited.allowedHosts}
            onChange={(allowedHosts: string[]) => onChange({ ...limited, allowedHosts })}
          >
            <FieldDescription>One per line. Hosts of the space’s secrets are always allowed.</FieldDescription>
          </ConfigField>
          {networkOptions.map(([key, id, label]) => {
            const toggle = (checked: boolean) => onChange({ ...limited, [key]: checked })
            return (
              <Field key={key} orientation="horizontal">
                <Checkbox id={id} checked={limited[key]} disabled={disabled} onCheckedChange={toggle} />
                <FieldLabel htmlFor={id}>{label}</FieldLabel>
              </Field>
            )
          })}
        </>
      ) : null}
    </FieldGroup>
  )
}

function TemplateDialog(props: {
  template?: EnvironmentTemplateInfo
  providers: readonly EnvironmentProviderInfo[]
  onClose: () => void
}) {
  const { template, providers, onClose } = props
  const create = RouterContext.useAction((api) => api["environment-template"].create)
  const update = RouterContext.useAction((api) => api["environment-template"].update)
  const { draft, change, input, id } = useSettingsDraft("environment", () =>
    EnvironmentForm.draftOf(template, providers.at(0)?.id),
  )
  const provider = providers.find((each) => each.id === draft.provider)
  const saving = template ? update : create
  const onSubmit = () => {
    const fields = EnvironmentForm.fields(draft)
    const onSuccess = () => {
      toast.success(template ? "Machine saved" : "Machine created")
      onClose()
    }
    if (template) update.mutate({ id: template.id, ...fields }, { onSuccess })
    else create.mutate({ ...fields, provider: draft.provider }, { onSuccess })
  }
  const bind = <K extends "config" | "networking">(key: K) => ({
    value: draft[key],
    disabled: saving.isPending,
    onChange: change(key),
  })
  const options = providers.map(EnvironmentForm.providerOption)
  const choose = (provider: string) => {
    change("provider")(provider)
    change("config")({})
    change("networking")(EnvironmentForm.unrestricted)
  }
  const sessions = {
    id: id("sessions"),
    min: 1,
    max: MachineTemplate.maximumSessionsPerEnvironment,
    value: draft.sessionsPerEnvironment,
    // ast-grep-ignore: no-number-or-default -- The field's minimum is 1, so an empty field and 0 both mean 1.
    onValueChange: (value: string) => change("sessionsPerEnvironment")(Number(value) || 1),
  }
  return (
    <OpenForm
      onClose={onClose}
      dismissible
      fields="scroll"
      title={template ? "Edit machine" : "Create machine"}
      description="Packages, size and network for a space’s brain or tools."
      submit={template ? "Save machine" : "Create machine"}
      pending={saving.isPending}
      disabled={!provider}
      onSubmit={onSubmit}
    >
      <InputField {...input("name")} label="Name" required placeholder="Media tools" />
      {template ? null : (
        <ConfigField label="Provider" options={options} value={draft.provider} onChange={choose}>
          {provider ? <FieldDescription>{provider.description}</FieldDescription> : null}
        </ConfigField>
      )}
      {provider ? <ConfigFields document={provider.configSchema} {...bind("config")} /> : null}
      <NetworkingFields provider={provider} {...bind("networking")} />
      <InputField {...sessions} label="Chats per machine" type="number">
        <FieldDescription>More chats start another copy.</FieldDescription>
      </InputField>
      <FieldError className="whitespace-pre-wrap">{saving.isError ? errorMessage(saving.error) : null}</FieldError>
    </OpenForm>
  )
}

function BuildError({ template }: { template: EnvironmentTemplateInfo }) {
  const retry = RouterContext.useAction((api) => api["environment-template"].retryBuild)
  const { id, name, buildError } = template
  if (!buildError) return null
  const onClick = () => retry.mutate({ id }, { onError: reportFailure("Couldn’t retry the build") })
  return (
    <div className="flex items-center gap-2">
      <ActionButton variant="outline" size="sm" pending={retry.isPending} onClick={onClick}>
        Retry build
      </ActionButton>
      <Dialog>
        <DialogTrigger render={<Button variant="ghost" size="sm" />}>Details</DialogTrigger>
        <DialogPanel title="Build failed" description={name} layout="wide">
          <CodeBlock variant="destructive" size="sm">
            <CodeBlockContent wrap className="max-h-80">
              {buildError}
            </CodeBlockContent>
          </CodeBlock>
          <DialogFooter showCloseButton />
        </DialogPanel>
      </Dialog>
    </div>
  )
}

export function EnvironmentsSettingsPage() {
  const { api, client } = RouterContext.useRouterContext()

  const providers = useQuery(api.environmentProvider.list.queryOptions()).data ?? []
  const templates = useQuery({
    ...Machines.options(client),
    refetchInterval: (query) =>
      query.state.data?.some((each) => each.buildStatus === "queued" || each.buildStatus === "building")
        ? EnvironmentForm.refreshEvery
        : false,
  })
  const operations = api["environment-template"]
  const archive = useMutation(operations.archive.mutationOptions())
  const affected = useMutation(operations.affectedSpaces.mutationOptions())
  const write = RouterContext.useWrite()
  // oxlint-disable-next-line ren/no-comments -- A change of a machine reaches a space's brains when they wake. This shuts down every space that uses the machine, so all of them apply it now, and names each space that it could not shut down.
  const [shutdown, shutdownDialog] = useConfirmation(
    (target: EnvironmentTemplateAffectedSpaces & { name: string }) => ({
      confirmation: {
        title: `Shut down the spaces of ${target.name}`,
        description: `All work in ${target.spaces.map((space) => space.name).join(", ")} stops. The files on their machines are deleted, and chat changes that were not saved may be lost.`,
        action: "Shut down spaces",
      },
      onConfirm: async () => {
        const results = await Promise.allSettled(target.spaces.map(({ id }) => write(api.space.shutdown, { id })))
        const failed = target.spaces.flatMap(({ name }, index) => {
          const result = results[index]
          return result?.status === "rejected" ? [`${name}: ${errorMessage(result.reason)}`] : []
        })
        if (failed.length > 0)
          toast.error("Couldn’t shut down some spaces", { description: failed.join(" "), duration: Infinity })
        else toast.success(`Shutting down ${plural(target.spaces.length, "space")}`)
      },
    }),
  )
  const [editing, setEditing] = useState<{ template?: EnvironmentTemplateInfo }>()
  const titles = new Map(providers.map((provider) => [provider.id, provider.title]))
  const titleOf = (template: EnvironmentTemplateInfo) => titles.get(template.provider) ?? template.provider
  const { query, toolbar } = useToolbarSearch("Search machines")
  const shown = (templates.data ?? []).filter((template) => Search.matches(query, template.name, titleOf(template)))
  const listError = reportFailure("Couldn’t list the spaces of the machine")
  const archiveError = reportFailure("Couldn’t archive the machine")
  const row = (template: EnvironmentTemplateInfo) => {
    const { id, name, buildStatus, networking } = template
    const description = `${titleOf(template)} · ${EnvironmentForm.hosts(networking)}`
    const onSuccess = (data: EnvironmentTemplateAffectedSpaces) =>
      data.spaces.length ? shutdown({ ...data, name }) : toast(`No space uses ${name}.`)
    const items = [
      { label: "Edit", icon: IconPencil, onSelect: () => setEditing({ template }) },
      {
        label: "Shut down spaces",
        icon: IconPlayerStopFilled,
        onSelect: () => affected.mutate({ id }, { onSuccess, onError: listError }),
      },
      {
        label: "Archive",
        icon: IconArchive,
        onSelect: () => archive.mutateAsync({ id }, { onError: archiveError }),
        confirm: {
          title: `Archive ${name}`,
          description: "Its running copies and their files are deleted.",
          action: "Archive machine",
        },
      },
    ]
    return (
      <Row key={id} title={name} badge={statusOf[buildStatus]} description={description}>
        <BuildError template={template} />
        <RowMenu label={`Actions for ${name}`} items={items} />
      </Row>
    )
  }
  return (
    <Page
      {...settingsPages.machines}
      actions={
        <>
          {toolbar}
          <Button onClick={() => setEditing({})} disabled={providers.length === 0}>
            <IconPlus />
            Create machine
          </Button>
        </>
      }
      loading={templates.isPending}
    >
      {templates.isPending ? <RowsSample count={3} /> : null}
      {!templates.isPending && shown.length === 0 ? (
        <EmptyState>{Search.empty(query, "No machines yet.")}</EmptyState>
      ) : null}
      {shown.length > 0 ? <Rows>{shown.map(row)}</Rows> : null}
      {shutdownDialog}
      {editing ? <TemplateDialog {...editing} providers={providers} onClose={() => setEditing(undefined)} /> : null}
    </Page>
  )
}

const words = /([a-z])([A-Z])/gu
const scalar = (value: JsonValue | undefined) => typeof value === "string" || typeof value === "number"

type Binding<T> = { value: T; disabled: boolean; onChange: (next: T) => void }

type Lines = Binding<string[]> & { id: string; label: string; placeholder: string | undefined }
type Control<V extends string | number> = ComponentProps<typeof Choice<V>> | Lines

function ConfigField<V extends string | number = string>(props: Control<V> & { children?: ReactNode }) {
  if ("options" in props) {
    const { children, ...choice } = props
    return (
      <Field>
        <FieldLabel>{choice.label}</FieldLabel>
        <Choice {...choice} className="w-full" />
        {children}
      </Field>
    )
  }
  const { value, onChange, ...field } = props
  const change = (text: string) => onChange(text.split("\n"))
  return (
    <TextareaField {...field} className="min-h-16 font-mono text-xs" value={value.join("\n")} onValueChange={change} />
  )
}

function ConfigFields(props: Binding<Config> & { document: JsonValue }) {
  const document = EnvironmentForm.object(props.document)
  const definitions = [document.definitions, document.$defs].find(EnvironmentForm.isNode) ?? {}
  const describe = (name: string, property: JsonValue) => {
    const ref = EnvironmentForm.object(property).$ref
    const node = typeof ref === "string" ? definitions[ref.slice(ref.lastIndexOf("/") + 1)] : property
    if (!EnvironmentForm.isNode(node)) return
    const { title, description, examples } = node
    const label = typeof title === "string" ? title : String.capitalize(name.replaceAll(words, "$1 $2").toLowerCase())
    const children =
      typeof description === "string" && description ? <FieldDescription>{description}</FieldDescription> : null
    const placeholder = Array.isArray(examples) ? EnvironmentForm.lines(examples.at(0))?.join("\n") : undefined
    return { node, placeholder, field: { label, disabled: props.disabled, children } }
  }
  const fields = (schema: Config, path: string, value: Config, change: (next: Config) => void): ReactNode => (
    <FieldGroup className="gap-4">
      {Record.collect(EnvironmentForm.object(schema.properties), (name, property) => {
        const info = describe(name, property)
        if (!info) return null
        const { node, placeholder, field } = info
        const id = `${path}-${name}`
        const current = value[name]
        const set = (next: JsonValue | undefined) =>
          change(next === undefined ? Record.remove(value, name) : { ...value, [name]: next })
        if (node.type === "object")
          return (
            <FieldSet key={name}>
              <FieldLegend variant="label">{field.label}</FieldLegend>
              {field.children}
              {fields(node, id, EnvironmentForm.object(current), set)}
            </FieldSet>
          )
        const text = scalar(current) ? current.toString() : ""
        if (Array.isArray(node.enum)) {
          const options = node.enum.filter(scalar).map((value) => ({ value, label: value.toString() }))
          const selected = text ? options.find((option) => option.label === text) : options.at(0)
          return <ConfigField key={name} {...field} options={options} value={selected?.value ?? text} onChange={set} />
        }
        if (node.type === "array") {
          const onChange = (next: string[]) => set(next.some((line) => line.trim()) ? next : undefined)
          const lines = EnvironmentForm.lines(current) ?? []
          return (
            <ConfigField key={name} {...field} id={id} value={lines} placeholder={placeholder} onChange={onChange} />
          )
        }
        const type = node.type === "number" || node.type === "integer" ? "number" : "text"
        const onValueChange = (next: string) => {
          if (next === "") set(undefined)
          else set(type === "number" ? Number(next) : next)
        }
        return <InputField key={name} {...field} id={id} type={type} value={text} onValueChange={onValueChange} />
      })}
    </FieldGroup>
  )
  return fields(EnvironmentForm.object(document.schema), "config", props.value, props.onChange)
}
