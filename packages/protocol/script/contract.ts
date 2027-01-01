import { Context, Option } from "effect"
import { HttpApi, HttpApiGroup } from "effect/http-api"
import { Primitive } from "../src/primitive.js"

const exceptions = new Map([
  [
    "infra",
    "Plans, applies and pulls an org spec: a diff and a reconcile across many records, which no primitive operation is.",
  ],
  [
    "app-tools",
    "Reads the tools of a registry app’s MCPs, a part of its listing that the catalog leaves out: no primitive operation addresses a part of a record.",
  ],
  [
    "app-skills",
    "Reads the instructions and files of an app’s skills, a part of the app that app.get leaves out: no primitive operation addresses a part of a record.",
  ],
  [
    "template-catalog",
    "Reads the published template catalog, which Ren fetches from its own source and no caller writes: a read-only catalog, which no primitive operation is.",
  ],
  [
    "template-install",
    "Previews and applies a template into a space: a plan and a write across many records, which no primitive operation is.",
  ],
  [
    "mcp-inspect",
    "Reads a remote MCP server live, before any app declares it: not a stored record, which no primitive operation addresses.",
  ],
  [
    "provider",
    "The organization's providers: their settings and model switches live in the provider's inference service, and a key passes through Ren to the inference service without a record. No primitive operation is a key test or a key that Ren never stores.",
  ],
  [
    "limits",
    "Reads the limits and the credit of a chat’s model from its inference service and billing: no record, and no primitive operation reads a part of another service.",
  ],
  ["health", "Server status for clients and load balancers."],
  ["feedback", "Sends a person’s or an agent’s feedback to the Ren team, and stores no record."],
  ["me", "The signed-in user and their active organization."],
  [
    "github-account",
    "The signed-in person’s GitHub link, one per Ren account: its status and an unlink that changes how they sign in, which no primitive operation is.",
  ],
  [
    "github-member",
    "Whether each member of the organization linked GitHub: a computed read over memberships, which no primitive operation is.",
  ],
  [
    "memory",
    "Reads and writes the files of an organization's or a space's memory by path, inside one record per memory: no primitive operation addresses a part of a record.",
  ],
  [
    "drive",
    "Uploads to and downloads from an organization's or a space's drive by path, in S3 and not in records: an upload and a download are links to S3, which no primitive operation is.",
  ],
  [
    "files",
    "Lists, reads and deletes the files of a drive or a memory by path, through one contract for every source: files are not records, and no primitive operation addresses a part of one.",
  ],
  [
    "icon",
    "Uploads an image and returns the URL of its cropped copy, keyed by the hash of its bytes: a stored file, not a record, which no primitive operation is.",
  ],
  ["sign-in", "The accounts a person can sign in with, before anyone is signed in."],
  ["invitation", "Invitation preview before the invitee signs in."],
  [
    "space-brain",
    "Counts what a change of a space's brain does to its chats, and starts that change: a computed read and a run across every chat of the space, which no primitive operation is.",
  ],
  [
    "space-invite-link",
    "Reads and resets the one invite link of a space, made on first read: a part of a space, which no primitive operation addresses.",
  ],
  [
    "join-link",
    "Previews and accepts a space invite link by its token, for a person who may not be in the organization yet: the token names the space, which no primitive operation does.",
  ],
  [
    "organization-invite-link",
    "Makes, lists and revokes the links that bring people into the organization: a part of the organization, which no primitive operation addresses.",
  ],
  [
    "organization-join-link",
    "Previews and accepts an organization invite link by its token, for a person who may not have an account yet: the token names the organization, which no primitive operation does.",
  ],
  [
    "machineTemplatePreview",
    "Previews a change of a machine: a computed read over its running copies that takes the input of an update, which no primitive operation is.",
  ],
  [
    "machineProvider",
    "The machine providers of the deployment and the config schema of each, for the machine template form.",
  ],
  [
    "devicePairing",
    "Finds, approves and denies a computer that waits with a short code: the code ends after 10 minutes, and an approval makes a device, which no primitive operation is.",
  ],
  [
    "devicePairingStart",
    "Starts a pairing and gives its terminal the device token, before anyone is signed in on that computer: no primitive operation runs without a caller.",
  ],
  [
    "channel-connect",
    "Lists the providers this server can install, starts an install (a write that returns a redirect), and lists the places an install reaches, read live from a provider that can be unavailable: no primitive operation is either.",
  ],
  [
    "repository",
    "Lists, for each git host, the repositories that the organization can read, read live from hosts that can be unavailable: not a page of stored records, which no primitive operation is.",
  ],
  [
    "credential-connect",
    "Starts a sign-in for one MCP of a profile: a write that returns a redirect, which no primitive operation is.",
  ],
  [
    "app-profile-reach",
    "Deletes a profile, and lists the profiles a chat or a new chat reaches with their gaps: a hard delete and two computed reads, which no primitive operation is.",
  ],
  [
    "ren-inference",
    "Proxies the Ren Inference Service, which stores the provider connections: a sign-in redirect, and reads and writes of records Ren does not hold, which no primitive operation is.",
  ],
  [
    "billing",
    "Proxies the billing service, which holds the plan state and calls the payment provider: a checkout redirect, plan changes and reads of records Ren does not hold, which no primitive operation is.",
  ],
  [
    "onboarding",
    "Reads and hides the organization’s onboarding checklist, one per organization: a part of the organization, which no primitive operation addresses.",
  ],
  [
    "insights",
    "Totals over usage events and task events for a range, grouped on request: a computed read, which no primitive operation is.",
  ],
  [
    "link",
    "Lists a chat’s tasks, pull requests, issues and threads, and a task’s pull requests, with their state read live from GitHub, which can be unavailable: computed reads, which no primitive operation is.",
  ],
  [
    "chat",
    "Short-lived access to a session's brain for the Chat API, the session's saved messages while the brain is not ready, the state of its device, and the models and hands a new session may use.",
  ],
])

const operations = [
  { name: "list", method: "GET", suffix: "" },
  { name: "get", method: "GET", suffix: "/:idOrSlug" },
  { name: "create", method: "POST", suffix: "" },
  { name: "update", method: "PATCH", suffix: "/:id" },
  { name: "archive", method: "DELETE", suffix: "/:id" },
]

const route = (method: string, path: string, identifier: string) => `${method} ${path} ${identifier}`

const checkGroup = (group: HttpApiGroup.Top) => {
  if (exceptions.has(group.identifier)) return []
  const annotation = Context.getOption(group.annotations, Primitive.Annotation)
  if (Option.isNone(annotation)) return [`${group.identifier} is neither a primitive nor a listed exception`]
  const definition = annotation.value
  const path = `/${definition.plural}`
  const expected = [
    ...operations
      .filter((operation) => operation.name in definition)
      .map((operation) =>
        route(operation.method, `${path}${operation.suffix}`, `${definition.name}.${operation.name}`),
      ),
    ...Object.keys({ ...definition.actions }).map((action) =>
      route("POST", `${path}/:id/${action}`, `${definition.name}.${action}`),
    ),
  ]
  const actual = Object.values(group.endpoints).map((endpoint) =>
    route(endpoint.method, endpoint.path, endpoint.identifier),
  )
  return [
    ...expected.filter((each) => !actual.includes(each)).map((each) => `${group.identifier} is missing ${each}`),
    ...actual.filter((each) => !expected.includes(each)).map((each) => `${group.identifier} has undeclared ${each}`),
  ]
}

export function checkContract<Id extends string, Groups extends HttpApiGroup.Constraint>(
  api: HttpApi.HttpApi<Id, Groups>,
) {
  const groups: Array<HttpApiGroup.Top> = []
  HttpApi.reflect(api, {
    onGroup: (options) => {
      groups.push(options.group)
    },
    onEndpoint: () => {},
  })
  return groups.flatMap(checkGroup)
}
