import { actionButton, Disclosure, InputField, TextareaField, TextField, textInput } from "./action-form.js"
import { createContext, use, useState, useTransition, type ReactNode } from "react"
import type { McpInspectionResult } from "@ren/client"
import {
  IconBook,
  IconCheck,
  IconChevronRight,
  IconCircleX,
  IconLink,
  IconPencil,
  IconPlus,
  IconTerminal2,
  IconTrash,
  IconX,
} from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button, IconButton } from "@ren/ui/button"
import { Dialog, DialogPanel, DialogTrigger } from "@ren/ui/dialog"
import { DropZone } from "./drop-overlay.js"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSeparator,
  FieldSet,
} from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { Item, ItemActions, ItemGroup, ItemMedia, ItemSummary } from "@ren/ui/item"
import { PopoverPanel } from "@ren/ui/popover"
import { OptionSelect, SelectField } from "./option-select.js"
import { Spinner } from "@ren/ui/spinner"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { cn } from "cn"
import { GitHubMark } from "../icons/brands.js"
import { AppIcon } from "./app-icon.js"
import { AddInput, resourceLayout, skillCaption, toolBody, ToolGroups } from "./app-list.js"
import { AppDraft } from "../lib/app-draft.js"
import { McpInspect } from "../lib/mcp-inspect.js"
import { SkillFolder } from "../lib/skill-folder.js"

export type AppStep = "tools" | "details"

export const toolProblem = ({ path }: AppDraft.Problem) =>
  /^(mcps|skills)(\.|$)/u.test(path) && !path.includes(".timeouts")

export interface FormContext {
  readonly state: {
    readonly draft: AppDraft.Draft
    readonly resolved: AppDraft.Resolution
    readonly editing: boolean
    readonly problems: ReadonlyArray<AppDraft.Problem>
    readonly nameError: string | undefined
  }
  readonly actions: {
    readonly change: (update: (draft: AppDraft.Draft) => AppDraft.Draft) => void
    readonly toSpec: () => void
  }
  readonly meta: { readonly inspection: (url: string) => McpInspect.Inspection | undefined }
}

const CustomAppForm = createContext<FormContext | null>(null)

export function FormBody(context: FormContext & { step: AppStep | undefined }) {
  const step = context.step
  const unplaced = ({ path }: AppDraft.Problem) =>
    !["name", "slug", "description"].includes(path) && (!path.startsWith("mcps.") || path.includes(".timeouts"))
  return (
    <CustomAppForm value={context}>
      {step ? (
        <ol
          aria-label="App setup"
          className="flex shrink-0 items-center gap-3 px-(--ui-space-3xl) pb-5 text-xs font-medium text-muted-foreground"
        >
          <li aria-current={step === "tools" ? "step" : undefined}>
            <span>{step === "details" ? <IconCheck className="size-3" /> : 1}</span>Tools and skills
          </li>
          <li aria-hidden className="h-px min-w-3 flex-1 bg-border" />
          <li aria-current={step === "details" ? "step" : undefined}>
            <span>2</span>App details
          </li>
        </ol>
      ) : null}
      <div key={step} data-part="body" className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <FieldGroup>
          {step !== "details" ? (
            <>
              <McpSection />
              <SkillsSection />
            </>
          ) : null}
          {step !== "tools" ? (
            <>
              <IdentitySection />
              <AdvancedSection />
            </>
          ) : null}
          <ProblemList problems={context.state.problems.filter(unplaced).map(AppDraft.label)} />
        </FieldGroup>
      </div>
    </CustomAppForm>
  )
}

type Patch<T> = Partial<T> | ((value: T) => Partial<T>)

const apply = <T,>(value: T, patch: Patch<T>): T => ({
  ...value,
  ...(typeof patch === "function" ? patch(value) : patch),
})

const updateRow = <T extends { key: string }>(rows: readonly T[], target: T, patch: Patch<T>) =>
  rows.map((row) => (row.key === target.key ? apply(row, patch) : row))

function useForm() {
  const context = use(CustomAppForm)
  if (!context) throw new Error("A custom app form part is outside CustomAppForm")
  const patch = (next: Patch<AppDraft.Draft>) => context.actions.change((draft) => apply(draft, next))
  const updateMcp = (mcp: AppDraft.Mcp, next: Patch<AppDraft.Mcp>) =>
    patch((draft) => ({ mcps: updateRow(draft.mcps, mcp, next) }))
  const problem = (path: string) =>
    context.state.problems.find((each) => each.path === path || each.path.startsWith(`${path}.`))?.message
  const editSpec = (className?: string) =>
    actionButton("Edit in Spec", context.actions.toSpec, { size: "sm", className })
  const identity = context.state.resolved.identity
  const change =
    <K extends keyof AppDraft.Draft>(key: K) =>
    (value: AppDraft.Draft[K]) =>
      patch({ [key]: value })
  const input = (key: "name" | "slug", label: string) => textInput(label, identity[key], change(key))
  return { ...context.state, ...context.meta, identity, patch, updateMcp, input, change, problem, editSpec }
}

const control = (id: string, label: string, value: string, onValueChange: (next: string) => void) => ({
  id,
  label,
  value,
  onValueChange,
})

function Hint(props: { children: string }) {
  return <FieldDescription className="text-xs">{props.children}</FieldDescription>
}

const addRow = (label: string, onAdd: () => void) =>
  actionButton(label, onAdd, { icon: IconPlus, size: "sm", className: "-ml-2 self-start text-muted-foreground" })

function removeButton(name: string, onClick: () => void) {
  const action = { "aria-label": `Remove ${name}`, onClick }
  return <IconButton {...action} icon={IconTrash} type="button" className="text-muted-foreground" />
}

function RowsField(props: {
  rows: readonly AppDraft.Row[]
  onChange: (rows: readonly AppDraft.Row[]) => void
  placeholder: string
  children: string
  literals?: boolean
}) {
  const { rows, onChange, literals } = props
  const label = literals ? "Env" : "Secrets"
  const add = () => onChange([...rows, AppDraft.row()])
  const input = (row: AppDraft.Row, column: "name" | "value") => {
    const change = (next: string) => onChange(updateRow(rows, row, { [column]: next }))
    const placeholder = column === "name" ? props.placeholder : "Value"
    return <Input key={column} placeholder={placeholder} {...textInput(`${label} ${column}`, row[column], change)} />
  }
  return (
    <Field className="[&>button]:w-auto">
      <FieldLabel>{label}</FieldLabel>
      {rows.map((row) => (
        <div key={row.key} className="flex items-center gap-2">
          {input(row, "name")}
          {literals ? input(row, "value") : null}
          {removeButton(row.name || label, () => onChange(rows.filter((each) => each.key !== row.key)))}
        </div>
      ))}
      <Hint>{props.children}</Hint>
      {addRow(literals ? "Add variable" : "Add secret", add)}
    </Field>
  )
}

function serverInfo(resolved: AppDraft.Resolved | undefined, inspect: FormContext["meta"]["inspection"]) {
  const { local, name, url } = resolved ?? {}
  if (local) return { icon: <IconTerminal2 />, badge: <span className="text-xs font-normal">Local</span> }
  const logo = resolved?.inspection?.server?.icon
  const icon = logo ? <AppIcon name={name || "MCP"} icon={logo} size="sm" /> : <IconLink />
  if (url?.protocol === "http:") return { icon, badge: null, notes: <Hint>Use an https URL.</Hint> }
  return { icon, ...serverStatus(url && inspect(url.href)) }
}

function serverStatus(inspection: McpInspect.Inspection | undefined) {
  if (!inspection) return {}
  const status = (mark: ReactNode, label: ReactNode, className?: string) => (
    <span className={cn("flex items-center gap-1.5 text-xs font-normal", className)}>
      {mark}
      {label}
    </span>
  )
  if (inspection.status === "checking")
    return { badge: status(<Spinner className="size-3" />, <span className="shimmer">Checking…</span>) }
  const result = inspection.result
  const notes =
    result?.auth.type === "basic" ? (
      <Hint>This server asks for a user name and password, which Ren does not support yet.</Hint>
    ) : null
  if (!result?.reachable)
    return {
      badge: status(<IconCircleX className="size-3.5" />, "Couldn’t reach", "text-destructive"),
      notes: (
        <>
          <Hint>Couldn’t reach the server. Check the URL, or create anyway.</Hint>
          {notes}
        </>
      ),
    }
  const { title, name, version } = result.server ?? {}
  const label = `${title || name || "Found"}${version ? ` · v${version}` : ""}`
  const mark = <IconCheck className="size-3.5 shrink-0 text-chart-2" />
  return { notes, badge: status(mark, <span className="truncate">{label}</span>, "max-w-48 min-w-0") }
}

const columns = (...fields: ReactNode[]) => <div className="grid grid-cols-2 gap-3">{fields}</div>
const fieldIds = { header: "key", scopes: "scopes", clientId: "client" }
const authSelect = { className: "w-40", contentClassName: "w-auto min-w-(--anchor-width)", placeholder: "Choose auth" }

function ServerOptions({ resolved }: { resolved: AppDraft.Resolved }) {
  const { mcp, choice, local, header, inspection, note } = resolved
  const { editing, updateMcp } = useForm()
  const set = (patch: Patch<AppDraft.Mcp>) => updateMcp(mcp, patch)
  const auth = (patch: Partial<AppDraft.Auth>) => set((each) => ({ auth: { ...each.auth, ...patch } }))
  const id = (suffix: string) => `mcp-${mcp.key}-${suffix}`
  const { keyIn, clientId, endpoint } = mcp.auth
  const field = (key: "name" | "slug" | "description" | keyof typeof fieldIds, label: string, placeholder?: string) => {
    const identity = key === "name" || key === "slug" || key === "description"
    const disabled = key === "slug" && editing && mcp.slug !== undefined
    const props = identity
      ? control(id(key), label, mcp[key] ?? resolved[key], (value) => set({ [key]: value }))
      : control(id(fieldIds[key]), label, key === "header" ? header : mcp.auth[key], (value) => auth({ [key]: value }))
    return <InputField key={key} {...props} disabled={disabled} placeholder={placeholder} />
  }
  const credentials = () => {
    if (choice !== "bearer" && choice !== "apiKey") return null
    const bearer = choice === "bearer"
    const change = (value: string) => set((each) => ({ values: { ...each.values, [choice]: value } }))
    const input = control(id(bearer ? "token" : "value"), bearer ? "Token" : "Value", mcp.values[choice], change)
    const secret = editing ? null : <InputField {...input} type="password" autoComplete="off" />
    const hint = keyIn === "query" ? `Sent in the URL as ?${header}=…` : `Sent as ${header}: …`
    const location = ([keyIn]: string[]) => {
      if (keyIn === "header" || keyIn === "query") auth({ keyIn })
    }
    const toggle = { value: [keyIn], onValueChange: location }
    return (
      <FieldGroup className="gap-2">
        {bearer ? (
          secret
        ) : (
          <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-3">
            {field("header", "Key", AppDraft.keyNames[keyIn])}
            {secret ?? <span />}
            <Field>
              <FieldLabel>Add to</FieldLabel>
              <ToggleGroup aria-label="Add the key to" variant="outline" spacing={0} {...toggle}>
                <ToggleGroupItem value="header">Header</ToggleGroupItem>
                <ToggleGroupItem value="query">Query</ToggleGroupItem>
              </ToggleGroup>
            </Field>
          </div>
        )}
        <Hint>{bearer ? "Sent as Authorization: Bearer …" : hint}</Hint>
        {editing ? <Hint>Connect the value in an account after you save.</Hint> : null}
      </FieldGroup>
    )
  }
  const picker = { ...authSelect, id: id("auth"), items: AppDraft.choices, value: choice ?? null }
  const select = {
    items: AppDraft.endpoints,
    value: endpoint,
    onChange: (endpoint: AppDraft.Endpoint) => auth({ endpoint }),
  }
  const connection = local ? (
    <>
      <RowsField literals placeholder="LOG_LEVEL" rows={mcp.env} onChange={(env) => set({ env })}>
        Literal values. Everyone who can read the app sees them.
      </RowsField>
      <RowsField placeholder="GITHUB_TOKEN" rows={mcp.secrets} onChange={(secrets) => set({ secrets })}>
        Env names. Ren asks for their values when you connect an account.
      </RowsField>
    </>
  ) : (
    <>
      <Field orientation="horizontal" className="gap-3">
        <FieldLabel htmlFor={picker.id} className="flex-none">
          Auth
        </FieldLabel>
        <OptionSelect {...picker} onValueChange={(choice) => choice !== "basic" && auth({ choice })} />
        {note ? <span className="text-xs text-muted-foreground">{note}</span> : null}
      </Field>
      {credentials()}
      {inspection?.reachable ? <ToolsLine name={resolved.name} result={inspection} /> : null}
    </>
  )
  return (
    <>
      {connection}
      <Disclosure label="More">
        {choice === "oauth" &&
          !local &&
          columns(
            field("scopes", "Scopes", "read write"),
            field("clientId", "Client ID"),
            clientId.trim() ? <SelectField key="endpoint" label="Token endpoint auth" {...select} /> : null,
          )}
        {columns(field("name", "Name"), field("slug", "Slug"))}
        {field("description", "Description")}
      </Disclosure>
    </>
  )
}

function DraftItem(props: { name: string; description: string; kind: "skill" | "mcp"; children: ReactNode }) {
  const skill = props.kind === "skill"
  return (
    <Item variant={skill ? "outline" : "muted"} size="xs">
      <ItemMedia variant={skill ? "icon" : "default"}>
        {skill ? <IconBook className="text-muted-foreground" /> : <AppIcon name={props.name} size="sm" />}
      </ItemMedia>
      <ItemSummary description={props.description} descriptionClassName={skill ? "line-clamp-1" : undefined}>
        {props.name}
      </ItemSummary>
      <ItemActions>{props.children}</ItemActions>
    </Item>
  )
}

type ServerProps = { mcp: AppDraft.Mcp; resolved: AppDraft.Resolved | undefined; first: boolean }

function ServerRow({ mcp, resolved, first }: ServerProps) {
  const form = useForm()
  if (mcp.kept) {
    const name = resolved?.name ?? mcp.slug ?? "MCP"
    return (
      <DraftItem kind="mcp" name={name} description={`${mcp.kept.transport.type} transport`}>
        {form.editSpec()}
      </DraftItem>
    )
  }
  const info = serverInfo(resolved, form.inspection)
  const problem = resolved && form.problem(`mcps.${resolved.slug}`)
  const invalid = problem !== undefined || undefined
  const remove = () => form.patch((draft) => ({ mcps: draft.mcps.filter((each) => each.key !== mcp.key) }))
  return (
    <FieldGroup className="gap-3">
      <Field data-invalid={invalid}>
        <InputGroup>
          <InputGroupAddon>{info.icon}</InputGroupAddon>
          <InputGroupInput
            id={`mcp-${mcp.key}`}
            {...textInput("MCP server URL or command", mcp.source, (source) => form.updateMcp(mcp, { source }))}
            aria-invalid={invalid}
            placeholder="Server URL or local command"
            spellCheck={false}
            // oxlint-disable-next-line jsx-a11y/no-autofocus -- the dialog opens to the URL field (S2)
            autoFocus={first && !form.editing}
          />
          <InputGroupAddon align="inline-end">
            {info.badge}
            {form.draft.mcps.length > 1 || mcp.source.trim() ? (
              <InputGroupButton size="icon-xs" aria-label="Remove MCP server" onClick={remove}>
                <IconX />
              </InputGroupButton>
            ) : null}
          </InputGroupAddon>
        </InputGroup>
        {info.notes}
        <FieldError>{problem}</FieldError>
      </Field>
      {resolved ? <ServerOptions resolved={resolved} /> : null}
    </FieldGroup>
  )
}

function ToolsLine(props: { name: string; result: McpInspectionResult }) {
  const tools = props.result.tools
  return (
    <div className="flex min-h-6.5 items-center justify-between gap-3 text-xs text-muted-foreground">
      <span>{McpInspect.toolCount(tools) ?? McpInspect.noTools(props.result)}</span>
      {tools?.length ? (
        <Dialog>
          <DialogTrigger render={<Button type="button" variant="ghost" size="sm" />}>
            View
            <IconChevronRight data-icon="inline-end" />
          </DialogTrigger>
          <DialogPanel
            {...resourceLayout}
            title={`${props.name} tools`}
            headerClassName="border-b py-4 pr-14 pl-6"
            data-dialog="tools"
          >
            <div data-part="body" className={toolBody}>
              <ToolGroups tools={tools} />
            </div>
          </DialogPanel>
        </Dialog>
      ) : null}
    </div>
  )
}

function McpSection() {
  const form = useForm()
  const servers = new Map(form.resolved.mcps.map((each) => [each.mcp.key, each]))
  const add = () => form.patch((draft) => ({ mcps: [...draft.mcps, AppDraft.emptyMcp()] }))
  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">MCP server</FieldLegend>
      {form.draft.mcps.map((mcp, index) => (
        <div key={mcp.key} className="flex flex-col gap-3">
          {index > 0 ? <FieldSeparator /> : null}
          <ServerRow mcp={mcp} resolved={servers.get(mcp.key)} first={index === 0} />
        </div>
      ))}
      {addRow(form.draft.mcps.length ? "Add another server" : "Add MCP server", add)}
    </FieldSet>
  )
}

const githubExample = "https://github.com/acme/skills/tree/main/release-notes"

function FromGitHub(props: { onAdd: (skills: AppDraft.Draft["skills"]) => void }) {
  const [open, setOpen] = useState(false)
  const [link, setLink] = useState<{ text: string; error?: string }>({ text: "" })
  const label = "Skill folder on GitHub"
  const input = textInput(label, link.text, (text) => setLink({ text }))
  const add = () => {
    const skill = SkillFolder.fromGitHub(link.text)
    if (!skill) return setLink({ ...link, error: `Use a folder link such as ${githubExample}.` })
    props.onAdd([skill])
    setLink({ text: "" })
    setOpen(false)
  }
  const trigger = (
    <Button type="button" variant="outline" size="sm">
      <GitHubMark data-icon="inline-start" />
      From GitHub
    </Button>
  )
  return (
    <PopoverPanel root={{ open, onOpenChange: setOpen }} trigger={trigger} className="w-96">
      <TextField id="skill-github" label={label} error={link.error}>
        {(attrs) => (
          <div className="flex gap-2">
            <AddInput {...attrs} {...input} placeholder={githubExample} onAdd={add} />
            {actionButton("Add skill", add, { variant: "default" })}
          </div>
        )}
      </TextField>
    </PopoverPanel>
  )
}

function refusedDrop(folder: SkillFolder.Refusal) {
  return (
    <Alert key={folder.name} variant="destructive" className="text-left">
      <IconCircleX />
      <AlertTitle>Couldn’t add “{folder.name}”</AlertTitle>
      <AlertDescription>
        <ul className="list-disc pl-4 text-xs">
          {folder.problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  )
}

function SkillsSection() {
  const form = useForm()
  const [refused, setRefused] = useState<readonly SkillFolder.Refusal[]>()
  const [reading, startReading] = useTransition()
  const skills = form.draft.skills.map(({ slug, skill }) => {
    const remove = () => form.patch((draft) => ({ skills: draft.skills.filter((each) => each.slug !== slug) }))
    return (
      <DraftItem kind="skill" key={slug} name={slug} description={skillCaption(skill)}>
        {removeButton(slug, remove)}
      </DraftItem>
    )
  })
  const add = (skills: AppDraft.Draft["skills"]) => {
    setRefused(undefined)
    const added = new Set(skills.map((each) => each.slug))
    form.patch((draft) => ({ skills: [...draft.skills.filter((each) => !added.has(each.slug)), ...skills] }))
  }
  const accept = (read: SkillFolder.Read) => (read._tag === "refused" ? setRefused(read.folders) : add(read.skills))
  const fail = () => setRefused([{ name: "the drop", problems: ["Ren couldn’t read the folder. Try Choose folder."] }])
  return (
    <FieldSet className="gap-3">
      <FieldLegend variant="label">Skills</FieldLegend>
      <DropZone
        label="Choose folder"
        busy={reading}
        errors={refused?.map(refusedDrop)}
        active="Drop to add the skills"
        hint="Drop skill folders here"
        onEntries={(entries) => startReading(() => entries.then(SkillFolder.read).then(accept, fail))}
      >
        <FromGitHub onAdd={add} />
      </DropZone>
      {skills.length ? <ItemGroup className="gap-1">{skills}</ItemGroup> : null}
    </FieldSet>
  )
}

function logoField({ identity, patch }: ReturnType<typeof useForm>) {
  const trigger = { "aria-label": "Change logo", "data-part": "logo", className: "shrink-0 p-0" }
  const logo = (
    <Button type="button" variant="ghost" size="icon" {...trigger}>
      <AppIcon {...identity} name={identity.name || "App"} />
    </Button>
  )
  const url = control("app-icon", "Logo URL", identity.icon ?? "", (icon) => patch({ icon: icon.trim() ? icon : null }))
  return (
    <PopoverPanel trigger={logo} className="w-80">
      <InputField {...url} placeholder="https://acme.dev/logo.png">
        <Hint>Leave it empty to use the letter tile.</Hint>
      </InputField>
    </PopoverPanel>
  )
}

function SlugLine() {
  const form = useForm()
  const slug = form.identity.slug
  const [active, setActive] = useState(false)
  if (active && !form.editing)
    return (
      <Input
        {...form.input("slug", "Slug")}
        // oxlint-disable-next-line jsx-a11y/no-autofocus -- the slug field opens from its edit button
        autoFocus
        onBlur={() => setActive(false)}
      />
    )
  const edit = { "aria-label": `Edit slug ${slug}`, onClick: () => setActive(true) }
  return (
    <FieldDescription className="flex items-center gap-1 text-xs">
      {slug ? `Slug: ${slug}` : "Ren creates a slug from the name."}
      {form.editing ? null : (
        <IconButton {...edit} icon={IconPencil} type="button" className="size-5 text-muted-foreground" />
      )}
    </FieldDescription>
  )
}

function IdentitySection() {
  const form = useForm()
  const nameError = form.nameError ?? form.problem("name") ?? form.problem("slug")
  const description = control("app-description", "Description", form.identity.description, form.change("description"))
  return (
    <FieldGroup className="gap-4">
      <TextField id="app-name" label="Name" error={nameError} extra={<SlugLine />}>
        {(attrs) => (
          <div className="flex items-center gap-2">
            {logoField(form)}
            <Input
              {...attrs}
              placeholder="Acme"
              {...form.input("name", "Name")}
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- Continue moves keyboard focus to the first field on the details step.
              autoFocus={!form.editing}
            />
          </div>
        )}
      </TextField>
      <InputField {...description} error={form.problem("description")} placeholder="Search and edit Acme docs" />
    </FieldGroup>
  )
}

function EnvironmentInputs({ server }: { server?: AppDraft.Resolved }) {
  const form = useForm()
  return Object.entries(server?.mcp.timeouts ?? form.draft.packages).map(([key, value]) => {
    const label = server ? `${server.slug} ${key} timeout in milliseconds` : `${key} packages`
    const input = textInput(label, value, (next) => {
      if (server) return form.updateMcp(server.mcp, (mcp) => ({ timeouts: { ...mcp.timeouts, [key]: next } }))
      form.patch((draft) => ({ packages: { ...draft.packages, [key]: next } }))
    })
    return (
      <InputGroup key={key}>
        {server ? null : <InputGroupAddon>{key}</InputGroupAddon>}
        <InputGroupInput {...input} inputMode={server ? "numeric" : undefined} placeholder={server ? key : undefined} />
        {server ? <InputGroupAddon align="inline-end">ms</InputGroupAddon> : null}
      </InputGroup>
    )
  })
}

function AdvancedSection() {
  const form = useForm()
  const draft = form.draft
  const servers = form.resolved.mcps.filter((each) => !each.mcp.kept)
  const webhooks = Object.keys(draft.webhooks ?? {}).length
  const hasProblem = form.problems.some(
    ({ path }) =>
      path.startsWith("environment") || path.startsWith("requiredCredentials") || path.includes(".timeouts"),
  )
  const build = control("app-build", "Build commands", draft.buildCommands, form.change("buildCommands"))
  return (
    <Disclosure label="Advanced" defaultOpen={hasProblem}>
      <Field>
        <FieldLabel>Packages</FieldLabel>
        <div className="grid grid-cols-2 gap-2">
          <EnvironmentInputs />
        </div>
        <Hint>Separate packages with spaces.</Hint>
      </Field>
      <TextareaField
        {...build}
        placeholder="corepack enable"
        className="min-h-16 font-mono text-xs"
        aria-label={build.label}
      >
        <Hint>One per line. They run in order after the packages.</Hint>
      </TextareaField>
      <RowsField placeholder="ACME_API_KEY" rows={draft.secrets} onChange={form.change("secrets")}>
        Env names the app’s skills and commands need. Ren asks for their values when you connect an account.
      </RowsField>
      {servers.length ? (
        <Field>
          <FieldLabel>MCP timeouts</FieldLabel>
          {servers.map((server) => (
            <div key={server.mcp.key} className="grid grid-cols-[6rem_repeat(3,minmax(0,1fr))] items-center gap-2">
              <span className="truncate text-xs text-muted-foreground">{server.slug}</span>
              <EnvironmentInputs server={server} />
            </div>
          ))}
        </Field>
      ) : null}
      <Field orientation="horizontal">
        <FieldLabel className="flex-none">Webhooks</FieldLabel>
        <span className="text-xs text-muted-foreground">{webhooks > 0 ? `${webhooks} set` : "None"}</span>
        {form.editSpec("ml-auto")}
      </Field>
    </Disclosure>
  )
}

export function ProblemList(props: { problems: ReadonlyArray<string> }) {
  return <FieldError errors={props.problems.map((message) => ({ message }))} />
}
