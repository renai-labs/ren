import { useState, type ComponentType, type ReactNode } from "react"
import type { AgentInfo } from "@ren/client"
import { Agent } from "@ren/schema/agent"
import { Search } from "@ren/schema/search"
import { Settings } from "@ren/schema/settings"
import { useQuery, useSuspenseQuery } from "@tanstack/react-query"
import { getRouteApi, Link, useNavigate } from "@tanstack/react-router"
import { IconArchive, IconArrowLeft, IconEye, IconPencil, IconPlus, IconRobot } from "@tabler/icons-react"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { FieldGroup } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { toast } from "@ren/ui/sonner"
import { formatDate } from "@ren/ui/time"
import { Equal, Record, Result, Schema, Struct } from "effect"
import {
  ActionForm,
  actionButton,
  InputField,
  optionalLabel,
  SubmitButton,
  TextareaField,
  textInput,
} from "../../components/action-form.js"
import { EmptyState, LoadFailure } from "../../components/empty-state.js"
import { rowLink } from "../../components/file-table.js"
import { defaultModel, ModelPicker, modelRef, modelSetting } from "../../components/model-picker.js"
import { pageBack, Page, PageActions, Row, Rows, TableLoading, ToolbarSection } from "../../components/page.js"
import { PermissionRules } from "../../components/permission-rules.js"
import { ToggleRow } from "../../components/preference-rows.js"
import { AgentAvatar } from "../../components/resource-avatar.js"
import { ResourceIconPicker } from "../../components/resource-icon-picker.js"
import { ResourceTable, RowLabel, textColumn } from "../../components/resource-table.js"
import { applyToRows } from "../../components/row-selection.js"
import { RowMenu } from "../../components/row-menu.js"
import { useSettingsDraft } from "../../components/settings-shared.js"
import { useToolbarSearch } from "../../components/toolbar-search.js"
import { Agents } from "../../lib/agents.js"
import { errorMessage, errorStatus, feedback, reportFailure } from "../../lib/errors.js"
import { pageLayouts } from "../../lib/page-layout.js"
import { RouterContext } from "../../lib/router-context.js"
import { useModels } from "../../lib/use-models.js"
import { settingsEditor, useInheritedRules, useOrganizationDefaults, useSpaceDefaults } from "../../lib/use-settings.js"
import { useSpaces } from "../../lib/use-spaces.js"

const editRoute = getRouteApi("/_authed/_shell/spaces/$spaceId/agents/$agentId/")
const newRoute = getRouteApi("/_authed/_shell/spaces/$spaceId/agents/new")

const problem = <A,>(schema: Schema.Decoder<A>) => {
  const decode = Schema.decodeUnknownResult(schema)
  return (value: A) => {
    const result = decode(value)
    return Result.isFailure(result) ? result.failure.message : undefined
  }
}

const checkName = problem(Agent.Name)
const stepsProblem = problem(Settings.Steps)
const nameProblem = (name: string) => {
  if (!name) return "Name the agent."
  return checkName(name) ?? (Agent.reserved.has(name) ? `${name} is reserved. Choose another name.` : undefined)
}

type EditorProps = { spaceId: string; agent?: AgentInfo }

const draftOf = (agent?: AgentInfo) => {
  const { instructions = "", model, steps } = agent?.settings ?? {}
  return {
    name: agent?.name ?? "",
    description: agent?.description ?? "",
    instructions,
    isSubagent: agent?.isSubagent ?? false,
    model: model && modelRef(model),
    steps: String(steps ?? ""),
  }
}

function useEditor({ agent, spaceId }: EditorProps) {
  const navigate = useNavigate()
  const readOnly = agent?.canUpdate === false
  const create = RouterContext.useAction((api) => api.agent.create)
  const update = RouterContext.useAction((api) => api.agent.update)
  const { draft, change, id, input } = useSettingsDraft("agent", () => draftOf(agent))
  const [submitted, setSubmitted] = useState(false)
  const [rejected, setRejected] = useState<{ field: "name" | "description"; value: string; message: string }>()
  const description = draft.description.trim()
  const limit = draft.steps.trim() ? Number(draft.steps) : undefined
  const problems = {
    name: nameProblem(draft.name),
    description: draft.isSubagent && !description ? "Describe when other agents should use this subagent." : undefined,
    steps: limit === undefined ? undefined : stepsProblem(limit),
  }
  if (rejected && rejected.value === draft[rejected.field]) problems[rejected.field] ??= rejected.message
  type Field = keyof typeof problems
  const bind = (key: Field) => ({ ...input(key), readOnly, error: submitted ? problems[key] : undefined })
  const submit = (form: HTMLFormElement) => {
    if (readOnly) return
    setSubmitted(true)
    const focus = (field: Field) => form.querySelector<HTMLElement>(`#${id(field)}`)?.focus()
    const first = Record.keys(problems).find((field) => problems[field])
    if (first) return focus(first)
    const onError = (error: unknown) => {
      const status = errorStatus(error)
      const field = (status === 409 && "name") || (status === 400 && "description")
      const message = errorMessage(error, "")
      if (!field || !message.toLowerCase().includes(field))
        return void reportFailure(agent ? "Couldn’t save the agent" : "Couldn’t create the agent")(error)
      setRejected({ field, value: draft[field], message })
      focus(field)
    }
    const data = {
      name: draft.name,
      isSubagent: draft.isSubagent,
      settings: {
        ...(agent
          ? Struct.omit(agent.settings, ["instructions", "model", "steps"])
          : { permissions: [], references: [] }),
        ...(draft.instructions.trim() && { instructions: draft.instructions }),
        ...(draft.model && { model: modelSetting(draft.model) }),
        ...(limit !== undefined && { steps: limit }),
      },
    }
    const onSuccess = (created: AgentInfo) => {
      if (agent) return void toast.success("Agent saved")
      toast.success(`${created.name} created`)
      void navigate({ ...Agents.link(spaceId, created.id), replace: true })
    }
    const done = { onSuccess, onError }
    if (agent) update.mutate({ ...data, id: agent.id, description: description || null }, done)
    else create.mutate({ ...data, ownerSpaceId: spaceId, ...(description && { description }) }, done)
  }
  return { draft, change, input, bind, readOnly, submit, pending: create.isPending || update.isPending }
}

function AgentForm(props: EditorProps & { spaceName: string }) {
  const { draft, change, input, bind, readOnly, submit, pending } = useEditor(props)
  const unchanged = props.agent !== undefined && Equal.equals(draft, draftOf(props.agent))
  const models = useModels()
  const space = useSpaceDefaults(props.spaceId)
  const organization = useOrganizationDefaults()
  const fallback = defaultModel(models.models, space.data?.settings.model, organization.data?.settings.model)
  const steps = bind("steps")
  const stepsHint = steps.error ? (
    <span className="text-destructive">{steps.error}</span>
  ) : (
    "Model iterations in one run before it must answer."
  )
  return (
    <ActionForm noValidate className="flex flex-col gap-8" onSubmit={submit}>
      <FieldGroup className="gap-6">
        <InputField
          {...bind("name")}
          label="Name"
          autoComplete="off"
          spellCheck={false}
          placeholder="code-reviewer"
          className="max-w-md font-mono"
          hint="Lowercase letters and digits, joined by dashes."
        />
        <TextareaField
          {...bind("description")}
          label={draft.isSubagent ? "Description" : optionalLabel("Description")}
          placeholder="Reviews pull requests for security and style."
          className="max-h-40 min-h-16"
          hint="Other agents read this to decide when to use it."
        />
        <TextareaField
          {...input("instructions")}
          readOnly={readOnly}
          label="Instructions"
          placeholder={"# Code reviewer\n\n- Flag any secret or token in the diff.\n- Keep each comment to one point."}
          className="min-h-48 font-mono"
          hint={`Added after ${props.spaceName}’s instructions.`}
        />
      </FieldGroup>
      <Rows>
        <Row title="Model" description={draft.model ? undefined : Agents.inheritedModel(draft)}>
          <ModelPicker
            {...models}
            value={draft.model ?? fallback}
            disabled={readOnly}
            onChange={(next) => change("model")(Equal.equals(next, fallback) ? undefined : next)}
          />
        </Row>
        <ToggleRow
          title="Subagent"
          description="Only other agents call it. It doesn’t take chats or tasks."
          checked={draft.isSubagent}
          disabled={readOnly}
          onCheckedChange={change("isSubagent")}
        />
        <Row title="Max steps" description={stepsHint}>
          <Input
            id={steps.id}
            readOnly={readOnly}
            {...textInput("Max steps", steps.value, steps.onValueChange)}
            aria-invalid={steps.error ? true : undefined}
            type="number"
            inputMode="numeric"
            min={1}
            max={1000}
            placeholder={String(Settings.defaultSteps)}
            className="w-24"
          />
        </Row>
      </Rows>
      {readOnly ? null : (
        <div className="flex justify-end">
          <SubmitButton pending={pending} disabled={unchanged}>
            {props.agent ? "Save agent" : "Create agent"}
          </SubmitButton>
        </div>
      )}
    </ActionForm>
  )
}

export function NewAgentPage() {
  return <AgentEditor spaceId={newRoute.useParams().spaceId} />
}

export function AgentPage() {
  const params = editRoute.useParams()
  const agent = useSuspenseQuery(RouterContext.useDetail((api) => api.agent, params.agentId)).data
  return <AgentEditor key={agent.id} agent={agent} spaceId={params.spaceId} />
}

function AgentEditor(props: EditorProps) {
  const spaces = useSpaces()
  const update = RouterContext.useAction((api) => api.agent.update)
  const { agent, spaceId } = props
  const spaceName = (id: string) => spaces.space(id)?.name
  const header = agent
    ? {
        title: agent.name,
        description: `${Agents.source(agent, spaceId, spaceName)} · Created ${formatDate(agent.createdAt)} · Updated ${formatDate(agent.updatedAt)}`,
        media: (
          <ResourceIconPicker
            label="Agent icon"
            className="rounded-lg"
            value={agent.icon}
            disabled={!agent.canUpdate}
            onChange={(icon) => update.mutateAsync({ id: agent.id, icon })}
          >
            <AgentAvatar icon={agent.icon} className="size-9 rounded-lg" />
          </ResourceIconPicker>
        ),
        menu: agent.canUpdate ? <AgentMenu agent={agent} spaceId={spaceId} /> : null,
      }
    : {
        title: "New agent",
        description: `Its own instructions and model, for work in ${spaceName(spaceId) ?? "this space"}.`,
      }
  return (
    <div className="contents">
      <Page
        {...pageLayouts.agentEditor}
        {...header}
        back={
          <Link to="/spaces/$spaceId/agents" params={{ spaceId }} className={pageBack}>
            <IconArrowLeft />
            Back to agents
          </Link>
        }
      >
        {agent && !agent.canUpdate ? (
          <Alert>
            <AlertDescription>
              {agent.ownerSpaceId === null
                ? "Built-in. Change how Ren behaves in this space under Instructions."
                : `Edit it in ${spaceName(agent.ownerSpaceId) ?? "its owner space"}.`}
            </AlertDescription>
          </Alert>
        ) : null}
        <AgentForm {...props} spaceName={spaceName(spaceId) ?? "the space"} />
        {agent ? <AgentPermissions agent={agent} spaceId={spaceId} /> : null}
      </Page>
    </div>
  )
}

function AgentPermissions({ agent, spaceId }: Required<EditorProps>) {
  const update = RouterContext.useAction((api) => api.agent.update)
  const { inherited } = useInheritedRules(useSpaceDefaults(agent.ownerSpaceId ?? spaceId))
  const settings = settingsEditor(agent.id, agent, update, "Couldn’t save the permissions")
  return (
    <ToolbarSection
      title="Permissions"
      description="Rules for this agent, on top of your organization’s and the space’s where a chat runs."
    >
      <PermissionRules {...settings.permissions} inherited={inherited} scopeName="This agent" />
    </ToolbarSection>
  )
}

function AgentMenu(props: { agent: AgentInfo; spaceId: string; list?: boolean }) {
  const navigate = useNavigate()
  const { agent, spaceId } = props
  const archive = RouterContext.useAction((api) => api.agent.archive)
  const done = feedback(`${agent.name} archived`, "Couldn’t archive the agent", () => {
    if (!props.list) void navigate({ to: "/spaces/$spaceId/agents", params: { spaceId }, replace: true })
  })
  const open = {
    label: agent.canUpdate ? "Edit" : "View",
    icon: agent.canUpdate ? IconPencil : IconEye,
    onSelect: () => navigate(Agents.link(spaceId, agent.id)),
  }
  const remove = {
    label: "Archive",
    icon: IconArchive,
    onSelect: () => archive.mutateAsync({ id: agent.id }, done),
    confirm: Agents.archiveConfirmation(agent),
  }
  return (
    <RowMenu
      label={`${agent.name} actions`}
      className="flex text-muted-foreground"
      items={[...(props.list ? [open] : []), ...(agent.canUpdate ? [remove] : [])]}
    />
  )
}

export function AgentsView(props: { spaceId: string; Tools: ComponentType<{ children: ReactNode }> }) {
  const { spaceId, Tools } = props
  const { api, platform } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const navigate = useNavigate()
  const agents = useQuery(Agents.listOptions(api, spaceId))
  const lookup = Agents.modelLookup(useModels().models)
  const spaces = useSpaces()
  const { query, toolbar } = useToolbarSearch("Search agents")
  const items = agents.data?.items.filter((agent) => agent.ownerSpaceId !== null)
  const open = () => void navigate({ to: "/spaces/$spaceId/agents/new", params: { spaceId } })
  const create = actionButton("New agent", open, { icon: IconPlus, variant: "default" })
  const columns = {
    Name: (agent: AgentInfo) => (
      <span className="flex min-w-0 items-center gap-2.5">
        <AgentAvatar icon={agent.icon} className="size-6 rounded-md" />
        <RowLabel detail={agent.description}>
          <Link {...Agents.link(spaceId, agent.id)} className={rowLink}>
            {agent.name}
          </Link>
        </RowLabel>
      </span>
    ),
    Type: {
      width: "w-24",
      className: "text-muted-foreground",
      cell: (agent: AgentInfo) => (agent.isSubagent ? "Subagent" : "Agent"),
    },
    Model: textColumn<AgentInfo>(
      (agent) => lookup(agent.settings.model)?.name ?? agent.settings.model?.modelId ?? Agents.inheritedModel(agent),
    ),
    Source: textColumn<AgentInfo>((agent) => Agents.source(agent, spaceId, (id) => spaces.space(id)?.name)),
    "": {
      width: "w-15",
      cell: (agent: AgentInfo) => (
        <span className="relative flex justify-end">
          <AgentMenu agent={agent} spaceId={spaceId} list />
        </span>
      ),
    },
  }
  return (
    <>
      <Tools>{toolbar}</Tools>
      <PageActions>{create}</PageActions>
      <TableLoading resource="agents" pending={agents.isPending} columns={Object.keys(columns)} count={3}>
        {agents.isLoadingError ? <LoadFailure resource="agents" onRetry={() => void agents.refetch()} /> : null}
        {items?.length === 0 ? (
          <EmptyState page icon={<IconRobot />} title="No custom agents yet" action={create}>
            Give an agent its own instructions and model for the work in this space.
          </EmptyState>
        ) : null}
        {items?.length ? (
          <ResourceTable
            fixed
            rows={items.filter((agent) => Search.matches(query, agent.name, agent.description))}
            selection={{
              label: "agents",
              name: (agent) => agent.name,
              copy: { "Copy links": (agent) => `${platform.appUrl}/spaces/${spaceId}/agents/${agent.id}` },
              remove: {
                action: "Archive",
                allowed: (agent) => agent.canUpdate,
                description:
                  "Schedules pause, webhook requests are skipped and open chats fall back to Ren. These agents leave the factory.",
                run: (selected) =>
                  applyToRows(selected, (agent) => write(api.agent.archive, { id: agent.id }), "Agents archived"),
              },
            }}
            tr={() => ({ className: "relative cursor-pointer" })}
            empty={Search.empty(query, "No custom agents yet.")}
            headerClassName="hover:bg-transparent"
            columns={columns}
          />
        ) : null}
      </TableLoading>
    </>
  )
}
