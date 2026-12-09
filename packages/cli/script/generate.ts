import { BunFileSystem } from "@effect/platform-bun"
import { Compile, EmitCli, Write } from "@ren/httpapi-codegen"
import { ClientApi } from "@ren/protocol/client"
import { Exposure } from "@ren/protocol/exposure"
import { Primitive } from "@ren/protocol/primitive"
import { Context, Effect } from "effect"
import { fileURLToPath } from "node:url"

interface Resource {
  readonly group: string
  readonly about: string
  readonly names?: Readonly<Record<string, Readonly<Record<string, string>>>>
  readonly path: EmitCli.Path
  readonly name: string
  readonly one: string
  readonly many: string
  readonly alias?: string | false
  readonly parent?: string
  readonly verbs?: Readonly<Record<string, string>>
  readonly descriptions?: Readonly<Record<string, string>>
}

const resources: ReadonlyArray<Resource> = [
  {
    group: "space",
    about: "Manage spaces",
    path: ["space"],
    name: "space",
    one: "a space",
    many: "spaces",
    descriptions: { shutdown: "Stop all work of a space and delete the files on its machines" },
  },
  {
    group: "space-member",
    about: "Manage space members",
    path: ["space", "member"],
    name: "member",
    one: "a space member",
    many: "a space’s members",
    parent: "spaceId",
    verbs: { create: "add", archive: "remove" },
    descriptions: { create: "Add a member to a space", archive: "Remove a member from a space" },
  },
  {
    group: "space-join-request",
    about: "Manage requests to join a space",
    path: ["space", "join-request"],
    name: "request",
    one: "a join request",
    many: "requests to join a space",
    descriptions: {
      list: "List the requests to join a space, or your own requests without --space",
      create: "Ask to join a shared space",
      approve: "Add the person who asked to the space",
      decline: "Decline a request to join a space",
      cancel: "Cancel your request to join a space",
    },
  },
  {
    group: "agent-membership",
    about: "Manage the agents in a space",
    path: ["space", "agent"],
    name: "membership",
    one: "an agent membership",
    many: "the agents in a space",
    alias: "agents",
    parent: "spaceId",
    verbs: { create: "add", archive: "remove" },
    descriptions: { create: "Add an agent to a space", archive: "Remove an agent from a space" },
  },
  {
    group: "space-settings",
    about: "Manage a space’s settings",
    path: ["space", "settings"],
    name: "space",
    one: "a space’s settings",
    many: "space settings",
    descriptions: { get: "Show a space’s settings", update: "Update a space’s settings" },
  },
  {
    group: "organization-settings",
    about: "Manage the organization’s settings",
    path: ["org", "settings"],
    name: "org",
    one: "the organization’s settings",
    many: "organization settings",
    alias: false,
    descriptions: { get: "Show the organization’s settings", update: "Update the organization’s settings" },
  },
  {
    group: "organization-member",
    about: "List the organization’s members",
    path: ["organization", "member"],
    name: "member",
    one: "an organization member",
    many: "the organization’s members",
  },
  {
    group: "organization-invitation",
    about: "Manage email invitations to the organization",
    path: ["organization", "invitation"],
    name: "invitation",
    one: "an invitation",
    many: "the organization’s email invitations",
    descriptions: {
      create: "Invite a person to the organization by email",
      cancel: "Cancel a pending invitation",
    },
  },
  {
    group: "agent",
    about: "Manage agents",
    path: ["agent"],
    name: "agent",
    one: "an agent",
    many: "agents",
    descriptions: { transferOwnership: "Move an agent to another space" },
  },
  {
    group: "app",
    about: "Manage apps",
    path: ["app"],
    name: "app",
    one: "an app",
    many: "apps",
    descriptions: { transferOwnership: "Move an app to another space" },
  },
  {
    group: "app-profile",
    about: "Manage app profiles",
    path: ["app", "profile"],
    name: "profile",
    one: "an app profile",
    many: "app profiles",
    descriptions: {
      access: "Change the spaces a shared profile reaches",
      link: "Choose the profile a dependency app uses",
      promote: "Share a private profile",
    },
    names: { link: { profileId: "to" } },
  },
  {
    group: "app-registry",
    about: "Browse the app registry",
    path: ["app", "registry"],
    name: "entry",
    one: "a registry app",
    many: "registry apps",
  },
  {
    group: "session",
    about: "Manage sessions",
    path: ["session"],
    name: "session",
    one: "a session",
    many: "sessions",
    descriptions: { prompt: "Send a message into a chat" },
  },
  {
    group: "task",
    about: "Manage tasks",
    path: ["task"],
    name: "task",
    one: "a task",
    many: "tasks",
    descriptions: { assign: "Assign a task", start: "Start a task", review: "Review a task", finish: "Finish a task" },
  },
  {
    group: "task-comment",
    about: "Manage task comments",
    path: ["task", "comment"],
    name: "comment",
    one: "a comment",
    many: "a task’s comments",
    parent: "taskId",
    verbs: { create: "add", archive: "remove" },
    descriptions: { create: "Comment on a task", update: "Edit a comment", archive: "Remove a comment" },
  },
  {
    group: "task-activity",
    about: "Read a task’s activity",
    path: ["task", "activity"],
    name: "activity",
    one: "a task’s activity",
    many: "a task’s activity",
    alias: false,
    parent: "taskId",
  },
  { group: "label", about: "Manage labels", path: ["label"], name: "label", one: "a label", many: "labels" },
  { group: "view", about: "Manage saved views", path: ["view"], name: "view", one: "a view", many: "views" },
  {
    group: "schedule",
    about: "Manage schedules",
    path: ["schedule"],
    name: "schedule",
    one: "a schedule",
    many: "schedules",
    descriptions: { pause: "Pause a schedule", resume: "Resume a schedule", run: "Run a schedule now" },
  },
  {
    group: "webhook",
    about: "Manage webhooks",
    path: ["webhook"],
    name: "webhook",
    one: "a webhook",
    many: "webhooks",
    descriptions: {
      rotateUrl: "Replace a webhook’s URL",
      setSigningSecret: "Set a webhook’s signing secret",
      revealSigningSecret: "Show a webhook’s signing secret",
      test: "Test a parser on a webhook’s recorded requests",
      replay: "Start the chats of a webhook’s recorded requests, 100 at a time",
    },
  },
  {
    group: "webhook-request",
    about: "Read the requests that reached a webhook",
    path: ["webhook-request"],
    name: "webhook-request",
    one: "a webhook request",
    many: "webhook requests",
    descriptions: { get: "Show one request with its headers and body" },
  },
  {
    group: "artifact",
    about: "Manage artifacts",
    path: ["artifact"],
    name: "artifact",
    one: "an artifact",
    many: "artifacts",
  },
  {
    group: "credential",
    about: "Manage credentials",
    path: ["credential"],
    name: "credential",
    one: "a credential",
    many: "credentials",
    descriptions: {
      rotate: "Replace a credential’s value",
      move: "Move a credential to another owner",
      copy: "Copy a credential to another owner",
      remove: "Remove a credential",
    },
  },
  {
    group: "environment-template",
    about: "Manage environment templates",
    path: ["environment", "template"],
    name: "template",
    one: "an environment template",
    many: "environment templates",
    descriptions: {
      retryBuild: "Retry the saved configuration’s failed build",
      affectedSpaces: "List the spaces that use a machine or still run on it",
    },
  },
  {
    group: "oauth-app",
    about: "Manage OAuth apps",
    path: ["oauth", "app"],
    name: "app",
    one: "an OAuth app",
    many: "OAuth apps",
  },
  {
    group: "oauth-session",
    about: "Manage OAuth sessions",
    path: ["oauth", "session"],
    name: "session",
    one: "an OAuth session",
    many: "OAuth sessions",
  },
  {
    group: "channel-install",
    about: "Manage channel installs",
    path: ["channel", "install"],
    name: "install",
    one: "a channel install",
    many: "channel installs",
    descriptions: { remove: "Remove a channel install" },
  },
  {
    group: "channel-mapping",
    about: "Manage channel mappings",
    path: ["channel", "mapping"],
    name: "mapping",
    one: "a channel mapping",
    many: "channel mappings",
    descriptions: { remove: "Remove a channel mapping" },
  },
]

const groups: ReadonlyArray<EmitCli.Group> = [
  { path: ["org"], description: "Manage the organization" },
  { path: ["memory"], description: "Manage memory files" },
  { path: ["drive"], description: "Manage drive files" },
  { path: ["files"], description: "List, read and delete drive and memory files" },
  { path: ["environment"], description: "Manage environments" },
  { path: ["oauth"], description: "Manage OAuth apps and sessions" },
  { path: ["mcp"], description: "Inspect MCP servers" },
  { path: ["channel"], description: "Manage channels" },
  { path: ["channel", "provider"], description: "Manage channel providers" },
  { path: ["channel", "place"], description: "Manage channel places" },
  { path: ["environment", "provider"], description: "Manage environment providers" },
  {
    path: ["inference"],
    description: "Manage inference providers and keys",
    handwritten: { module: "../inference/commands.js", name: "subcommands" },
  },
  { path: ["inference", "connection"], description: "Manage provider connections" },
  { path: ["inference", "key"], description: "Manage inference keys" },
  { path: ["repository"], description: "Manage repositories", alias: "repositories" },
  { path: ["space", "invite-link"], description: "Manage a space’s invite link" },
  { path: ["organization"], description: "Manage the organization" },
  { path: ["organization", "invite-link"], description: "Manage organization invite links" },
  { path: ["billing"], description: "Manage the organization’s plan and billing" },
  { path: ["billing", "plan"], description: "Manage plans" },
  { path: ["billing", "invoice"], description: "Manage invoices" },
]

const gets: Readonly<Record<string, string>> = {
  "Space.ID": "space.get",
  "Agent.ID": "agent.get",
  "App.ID": "app.get",
  "Task.ID": "task.get",
  "Schedule.ID": "schedule.get",
  "Webhook.ID": "webhook.get",
  "AppProfile.ID": "app-profile.get",
}

const references: Readonly<Record<string, { readonly title: string; readonly group: string; readonly name?: string }>> =
  {
    spaceId: { title: "Space", group: "space" },
    ownerSpaceId: { title: "Space", group: "space", name: "space" },
    defaultSpaceId: { title: "Default space", group: "space", name: "default-space" },
    agentId: { title: "Agent", group: "agent" },
    appId: { title: "App", group: "app" },
    taskId: { title: "Task", group: "task" },
    parentId: { title: "Parent task", group: "task" },
    scheduleId: { title: "Schedule", group: "schedule" },
    webhookId: { title: "Webhook", group: "webhook" },
    profileId: { title: "App profile", group: "app-profile" },
  }

const resolved = (name: string, operation: string) => ({
  names: { id: name },
  lookups: { id: { operation, input: "idOrSlug", output: "id" } },
})

const extra: ReadonlyArray<EmitCli.Command> = [
  {
    operation: "space.profiles",
    path: ["space", "profiles"],
    description: "List the profiles a new chat reaches",
    ...resolved("space", "space.get"),
  },
  {
    operation: "space-invite-link.get",
    path: ["space", "invite-link", "get"],
    description: "Show a space’s invite link, and make it the first time",
    ...resolved("space", "space.get"),
  },
  {
    operation: "space-invite-link.reset",
    path: ["space", "invite-link", "reset"],
    description: "Stop a space’s invite link and make a new one",
    ...resolved("space", "space.get"),
  },
  {
    operation: "session.profiles",
    path: ["session", "profiles"],
    description: "List the profiles a chat reaches",
    ...resolved("session", "session.get"),
  },
  {
    operation: "session.links",
    path: ["session", "links"],
    description: "List a chat’s tasks, pull requests, issues and threads",
    ...resolved("session", "session.get"),
  },
  {
    operation: "session.usage",
    path: ["session", "usage"],
    description: "Show what a chat and its subagents cost",
    ...resolved("session", "session.get"),
  },
  {
    operation: "session.pullRequests",
    path: ["session", "pull-requests"],
    description: "List a chat’s pull requests and their state",
    ...resolved("session", "session.get"),
  },
  {
    operation: "session.permissions",
    path: ["session", "permissions"],
    description: "Show the permission rules of a chat, or decide one request",
    ...resolved("session", "session.get"),
  },
  {
    operation: "task.pullRequests",
    path: ["task", "pull-requests"],
    description: "List a task’s pull requests and their state",
    ...resolved("task", "task.get"),
  },
  {
    operation: "app-skills.get",
    path: ["app", "skills"],
    description: "Read an app’s skills with their instructions and files",
    arguments: ["idOrSlug"],
    names: { idOrSlug: "app" },
    descriptions: { idOrSlug: "App slug or ID" },
  },
  {
    operation: "app-tools.get",
    path: ["app", "registry", "tools"],
    description: "List the tools of a registry app’s MCPs",
    arguments: ["idOrSlug"],
    names: { idOrSlug: "app" },
    descriptions: { idOrSlug: "Registry app slug or ID" },
  },
  {
    operation: "app-profile.delete",
    path: ["app", "profile", "delete"],
    description: "Delete an app profile",
    ...resolved("profile", "app-profile.get"),
  },
  {
    operation: "schedule-run.list",
    path: ["schedule", "runs"],
    description: "List a schedule’s runs",
    arguments: ["scheduleId"],
  },
  { operation: "memory.list", path: ["memory", "list"] },
  { operation: "memory.read", path: ["memory", "read"], arguments: ["path"] },
  { operation: "memory.write", path: ["memory", "write"], arguments: ["path"] },
  { operation: "memory.edit", path: ["memory", "edit"], arguments: ["path"] },
  { operation: "memory.delete", path: ["memory", "delete"], arguments: ["path"] },
  { operation: "drive.download", path: ["drive", "download"], arguments: ["path"] },
  { operation: "files.list", path: ["files", "list"] },
  { operation: "files.read", path: ["files", "read"], arguments: ["path"] },
  { operation: "files.delete", path: ["files", "delete"], arguments: ["path"] },
  { operation: "credential.connect", path: ["credential", "connect"], description: "Sign in to an MCP of a profile" },
  {
    operation: "mcp.inspect",
    path: ["mcp", "inspect"],
    description: "Read a remote MCP server’s auth and tools",
    arguments: ["url"],
  },
  { operation: "environmentProvider.list", path: ["environment", "provider", "list"] },
  { operation: "environmentProvider.brains", path: ["environment", "provider", "brains"] },
  { operation: "channel-provider.list", path: ["channel", "provider", "list"] },
  { operation: "channel-place.list", path: ["channel", "place", "list"], names: { installId: "install" } },
  { operation: "channel-install.start", path: ["channel", "install", "start"] },
  { operation: "ren-inference.connection.list", path: ["inference", "connection", "list"] },
  {
    operation: "ren-inference.connection.rename",
    path: ["inference", "connection", "rename"],
    names: { id: "connection" },
    descriptions: { id: "Connection ID" },
  },
  {
    operation: "ren-inference.connection.remove",
    path: ["inference", "connection", "remove"],
    names: { id: "connection" },
    descriptions: { id: "Connection ID" },
  },
  { operation: "ren-inference.key.list", path: ["inference", "key", "list"] },
  { operation: "ren-inference.key.usage", path: ["inference", "key", "usage"] },
  { operation: "ren-inference.key.create", path: ["inference", "key", "create"] },
  {
    operation: "ren-inference.key.revoke",
    path: ["inference", "key", "revoke"],
    names: { id: "key" },
    descriptions: { id: "Key ID" },
  },
  {
    operation: "organization-invite-link.create",
    path: ["organization", "invite-link", "create"],
    description: "Make a link that brings people into the organization",
  },
  {
    operation: "organization-invite-link.list",
    path: ["organization", "invite-link", "list"],
    description: "List the invite links that still work",
  },
  {
    operation: "organization-invite-link.revoke",
    path: ["organization", "invite-link", "revoke"],
    description: "Stop an organization invite link",
    names: { id: "link" },
    descriptions: { id: "Invite link ID" },
  },
  { operation: "repository.list", path: ["repository", "list"] },
  { operation: "billing.get", path: ["billing", "get"] },
  { operation: "billing.plan.list", path: ["billing", "plan", "list"] },
  { operation: "billing.invoice.list", path: ["billing", "invoice", "list"] },
  {
    operation: "billing.invoice.url",
    path: ["billing", "invoice", "url"],
    names: { id: "invoice" },
    descriptions: { id: "Invoice ID" },
  },
  { operation: "billing.subscribe", path: ["billing", "subscribe"] },
  { operation: "billing.change-plan", path: ["billing", "change-plan"] },
  { operation: "billing.cancel", path: ["billing", "cancel"] },
  { operation: "billing.portal", path: ["billing", "portal"] },
  { operation: "feedback.report", path: ["feedback"], arguments: ["message"] },
]

const elsewhere = new Map([
  ["health.get", "ren health"],
  ["me.get", "ren whoami"],
  ["me.update", "A person sets their time zone in Settings in the app; an agent sets it in chat."],
  ["me.requestDeletion", "A person deletes their account from Settings in the app, after a confirmation."],
  ["provider.list", "An admin manages providers in Settings → Providers; an agent reads them in chat."],
  ["provider.update", "An admin changes a provider in Settings → Providers."],
  ["provider.key.save", "An admin pastes a provider key in Settings → Providers."],
  ["provider.key.remove", "An admin removes a provider key in Settings → Providers."],
  ["provider.models.list", "An admin reads a provider's models in Settings → Providers; an agent reads them in chat."],
  ["provider.models.update", "An admin switches a provider's models in Settings → Providers."],
  ["limits.get", "The chat shows its model's limits; an agent reads them in chat."],
  ["onboarding.get", "The app shows the onboarding checklist; an agent reads it in chat."],
  ["onboarding.complete", "The app's checklist, or an agent in chat, marks a step done."],
  ["onboarding.dismiss", "A person hides the checklist in the app."],
  ["insights.query", "Usage pages in the app show insights; an agent reads them in chat."],
  ["infra.plan", "ren infra plan"],
  ["infra.apply", "ren infra apply"],
  ["infra.pull", "ren infra pull"],
  ["session.create", "A new session needs an ID the client makes; it comes with the chat commands."],
  ["chat.access", "Chat commands, which stream."],
  ["chat.messages", "Chat commands, which stream."],
  ["chat.retry", "Chat commands, which stream."],
  ["chat.prepare", "Chat commands, which stream."],
  ["chat.models", "Chat commands, which stream."],
  ["invitation.preview", "The sign-up page shows an invitation before its invitee signs in."],
  ["organization-join-link.preview", "The join page shows an organization invite link to the person who opens it."],
  ["organization-join-link.accept", "The join page adds the person to the organization, then opens its first space."],
  ["join-link.preview", "The join page shows a space invite link to the person who opens it."],
  ["join-link.accept", "The join page adds the person to the space, then opens it."],
  ["ren-inference.signIn.start", "A subscription sign-in opens the vendor's page from the app's Connect dialog."],
  ["ren-inference.signIn.complete", "The code the vendor's page shows is pasted in the app's Connect dialog."],
  ["ren-inference.key.secret", "ren inference setup"],
  ["ren-inference.harness-plan", "ren inference setup"],
  ["drive.startUpload", "The upload posts its file to the bucket with the returned form; the app does it."],
  ["app.request-connect", "An agent asks the person to connect an app; the chat shows the card."],
  ["channel-install.request-connect", "An agent asks the person to link a channel; the chat shows the card."],
  ["template-catalog.list", "The site lists templates; an agent reads the catalog in chat."],
  ["template-catalog.get", "The site shows a template; an agent reads one in chat."],
  ["template-install.preview", "The app's install dialog, or an agent in chat, previews an install."],
  [
    "template-install.apply",
    "The app's install dialog, or an agent in chat after the person confirms, applies an install.",
  ],
])

const handwritten = new Set(["login", "logout", "whoami", "upgrade", "health", "infra", "api"])

const standard: Readonly<Record<string, (resource: Resource) => string>> = {
  list: (resource) => `List ${resource.many}`,
  get: (resource) => `Show ${resource.one}`,
  create: (resource) => `Create ${resource.one}`,
  update: (resource) => `Update ${resource.one}`,
  archive: (resource) => `Archive ${resource.one}`,
}

const contract = Compile.compile(ClientApi)

const sdk = Object.values(ClientApi.groups).filter(
  (group) => Context.getOrUndefined(group.annotations, Exposure) === "sdk",
)

const fieldsOf = (operation: string) => {
  const endpoint = contract.groups
    .flatMap((group) => group.endpoints)
    .find((each) => each.endpoint.identifier === operation)
  return endpoint === undefined ? [] : EmitCli.inputs(endpoint)
}

const capitalized = (text: string) => `${text.at(0)?.toUpperCase() ?? ""}${text.slice(1)}`

const kebab = (name: string) => name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)

const shaped = (command: EmitCli.Command, own?: { readonly resource: Resource; readonly self: string | undefined }) => {
  const fields = fieldsOf(command.operation)
  const parent = own?.resource.parent
  const lookups = Object.fromEntries(
    fields.flatMap((field) => {
      if (field.name === "id" && field.source === "params")
        return own?.self === undefined ? [] : [[field.name, { operation: own.self, input: "idOrSlug", output: "id" }]]
      const operation = field.identifier === undefined ? undefined : gets[field.identifier]
      return operation === undefined ? [] : [[field.name, { operation, input: "idOrSlug", output: "id" }]]
    }),
  )
  const names = Object.fromEntries(
    fields.flatMap((field) => {
      const reference = references[field.name]
      if (reference?.name !== undefined) return [[field.name, reference.name]]
      if (own !== undefined && field.source === "params" && (field.name === "id" || field.name === "idOrSlug"))
        return [[field.name, own.resource.name]]
      return []
    }),
  )
  const descriptions = Object.fromEntries(
    fields.flatMap((field) => {
      const reference = references[field.name]
      if (reference !== undefined) return [[field.name, `${reference.title} ${accepts(reference.group)}`]]
      const lookup = command.lookups?.[field.name]
      if (own === undefined && lookup !== undefined)
        return [
          [
            field.name,
            `${capitalized(command.names?.[field.name] ?? field.name)} ${accepts(lookup.operation.slice(0, lookup.operation.lastIndexOf(".")))}`,
          ],
        ]
      if (own === undefined || field.source !== "params") return []
      const title = capitalized(own.resource.name)
      if (field.name === "idOrSlug" || field.name === "id")
        return [[field.name, `${title} ${accepts(own.resource.group)}`]]
      return []
    }),
  )
  const parentField = fields.find((field) => field.name === parent)
  return {
    ...command,
    descriptions: { ...descriptions, ...command.descriptions },
    ...(parentField === undefined
      ? {}
      : {
          arguments: [
            parentField.name,
            ...fields.filter((field) => field.source === "params").map((field) => field.name),
          ],
        }),
    names: { ...names, ...command.names },
    lookups: { ...lookups, ...command.lookups },
  }
}

const accepts = (group: string) => {
  const found = sdk.find((each) => each.identifier === group)
  if (found === undefined) throw new Error(`Not an SDK group: ${group}`)
  return Context.getOrUndefined(found.annotations, Primitive.Annotation)?.get === "slug" ? "slug or ID" : "ID"
}

const groupOf = (resource: Resource) => {
  const group = sdk.find((each) => each.identifier === resource.group)
  if (group === undefined) throw new Error(`Not an SDK group: ${resource.group}`)
  return group
}

const definitionOf = (resource: Resource) => {
  const definition = Context.getOrUndefined(groupOf(resource).annotations, Primitive.Annotation)
  if (definition === undefined) throw new Error(`Not a primitive: ${resource.group}`)
  return definition
}

const primitive = resources.flatMap((resource) => {
  const self = definitionOf(resource).get === undefined ? undefined : `${resource.group}.get`
  return Object.keys(groupOf(resource).endpoints)
    .filter((operation) => !elsewhere.has(operation))
    .map((operation) => {
      const action = operation.slice(resource.group.length + 1)
      const description = resource.descriptions?.[action] ?? standard[action]?.(resource)
      if (description === undefined) throw new Error(`Describe ${operation} in the command table`)
      return shaped(
        {
          operation,
          path: [...resource.path, resource.verbs?.[action] ?? kebab(action)],
          description,
          ...(resource.names?.[action] === undefined ? {} : { names: resource.names[action] }),
        },
        { resource, self },
      )
    })
})

const aliased = resources.map((resource): EmitCli.Group => {
  const prefix = `${resource.path.slice(0, -1).join("-")}-`
  const plural = definitionOf(resource).plural
  const declared = plural.startsWith(prefix) ? plural.slice(prefix.length) : plural
  const alias = resource.alias === false ? undefined : (resource.alias ?? declared)
  if (alias === undefined || alias === resource.path.at(-1)) return { path: resource.path, description: resource.about }
  return { path: resource.path, description: resource.about, alias }
})

const commands = [...primitive, ...extra.map((command) => shaped(command))]

const placed = new Set([...commands.map((command) => command.operation), ...elsewhere.keys()])
const unplaced = sdk.flatMap((group) => Object.keys(group.endpoints)).filter((operation) => !placed.has(operation))
if (unplaced.length > 0) throw new Error(`Place these operations in the command table: ${unplaced.join(", ")}`)
const taken = commands.find((command) => handwritten.has(command.path[0]))
if (taken !== undefined) throw new Error(`Generated command collides with a handwritten one: ${taken.path.join(" ")}`)

await Effect.runPromise(
  Write.write(
    EmitCli.emitCli(contract, {
      module: "@renai-labs/sdk/effect",
      api: "ClientApi",
      runtime: "../operation.js",
      groups: [...groups, ...aliased],
      commands,
    }),
    fileURLToPath(new URL("../src/generated", import.meta.url)),
  ).pipe(Effect.provide(BunFileSystem.layer)),
)
