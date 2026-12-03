import {
  Apps,
  type AppInfo,
  type AppProfileInfo,
  type AppProfilePage,
  type AppRegistryInfo,
  type McpInspectionResult,
} from "@ren/client"
import { use } from "react"
import { AppCategories } from "../../../../src/features/apps/app-categories.js"
import { fail, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"
import { many, paged, shape, text } from "../../kit/samples.js"
import type { Ctx } from "../../kit/story.js"

type CatalogApp = Apps.CatalogApp

export const ids = {
  me: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC",
  priya: "usr_01M8BC64GW3R9WMDT9BRAX7X2Z",
  marcus: "usr_01M8BC6D9B9ADDCGV5BT4SNFPN",
  organization: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  personal: "spc_01M8A7MYPVWGMA9JS92HH8JFEJ",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  growth: "spc_01M8BC4VS2E1BTKTDVAC5EYN72",
  support: "spc_01M8BC4VT9R2JRNHE02XKFH9MM",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  priyaPersonal: "spc_01M8BC6GZZ5BY5NSARQ3N69WW0",
  github: "app_01M8BC2C8JCC6XMGDGC41MSMGV",
  figma: "app_01M8BC2C4YFB2BB4K3KT693CNG",
  sentry: "app_01M8BC2CYSRNV1Y1D26DS2HN1J",
  linear: "app_01M8BC2CM4PV33PYPRFFCD6KHD",
  notion: "app_01M8BC2CSBGQF1376TE0MDEQ0F",
  gmail: "app_01M8BC2C8TM865HWTER9DGNS0M",
  stripe: "app_01M8BC2D3NMPBH475RKEQ1Y6BQ",
  intercom: "app_01M8BC2CJ2CD5QPJAKRRWG1XY7",
  vercel: "app_01M8BC2D7MGV3WN9ER0AHS5C5P",
  posthog: "app_01M8BC2CV52K1VAD5D06S0H0H1",
  exa: "app_01M8BC2C27MXFVXPMBXCZ3FVT0",
  apollo: "app_01M8BC2BREAJZ1X6JNRKTPDHTC",
  missing: "app_01M8ZZZZZZZZZZZZZZZZZZZZZZ",
} as const

export const keys = {
  registry: "GET /app-registry?page=1&pageSize=100",
  engineering: "GET /app-registry?category=engineering&page=1&pageSize=30",
  profiles: "GET /app-profiles?page=1&pageSize=100",
  connected: "GET /apps?connected=true&page=1&pageSize=100",
  featured: `GET /app-registry?${new URLSearchParams([
    ["page", "1"],
    ["pageSize", "100"],
    ...AppCategories.featured.toSorted().map((slug) => ["slugs", slug]),
  ]).toString()}`,
} as const

interface RegistryPage {
  items: AppRegistryInfo[]
  page: number
  pageSize: number
  total: number
}
interface AppPage {
  items: AppInfo[]
  page: number
  pageSize: number
  total: number
}

export const names = {
  recorded: undefined,
  long: [text.sentences, text.unbreakable, text.identifier, text.typical],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics, shape.mixed],
} as const

export const captions = {
  recorded: undefined,
  long: [text.paragraph, text.url, text.unbreakable],
  scripts: [shape.mixed, shape.cjk, shape.rtl],
} as const

export type Names = keyof typeof names

export async function catalog(): Promise<AppRegistryInfo[]> {
  const bodies = await Promise.all(
    [keys.registry, keys.featured, keys.engineering].map((key) => recorded<RegistryPage>(key)),
  )
  const byId = new Map(bodies.flatMap((body) => body.items).map((app) => [app.id, app] as const))
  return [...byId.values()].toSorted((left, right) => left.name.localeCompare(right.name))
}

export function renamed<App extends { name: string; description: string }>(
  apps: ReadonlyArray<App>,
  ctx: Ctx,
  key = "names",
): App[] {
  const list = names[ctx.get<Names>(key)]
  const notes = captions[ctx.get<Names>(key)]
  if (!list || !notes) return [...apps]
  return apps.map((app, index) => ({
    ...app,
    name: list[index % list.length]!,
    description: notes[index % notes.length]!,
  }))
}

const categoriesOf = (app: AppRegistryInfo) => Object.values(app.listing.categories).flat()

export function registry(ctx: Ctx, options: { count?: string; empty?: boolean; managed?: boolean } = {}) {
  return async (request: MockRequest) => {
    const all = (await catalog()).filter((app) => !options.managed || app.managed)
    const body = await recorded<RegistryPage>(keys.registry)
    if (options.empty) return paged(request, body, [])
    const slugs = request.query.getAll("slugs")
    if (slugs.length > 0) return paged(request, body, renamed(all.filter((app) => slugs.includes(app.slug)), ctx))
    const search = (request.query.get("search") ?? "").toLowerCase()
    const category = request.query.get("category")
    const scoped = category ? all.filter((app) => categoriesOf(app).includes(category)) : all
    const sized = options.count ? many(scoped, ctx.number(options.count)) : scoped
    const named = renamed(sized, ctx)
    return paged(
      request,
      body,
      named.filter((app) => !search || `${app.name} ${app.description}`.toLowerCase().includes(search)),
    )
  }
}

const spaces = [ids.engineering, ids.growth, ids.support, ids.factory, ids.general] as const

const customNames = [
  ["Incident runbooks", "Look up the runbook for an alert and post the steps in the channel"],
  ["Release notes", "Draft release notes from merged pull requests"],
  ["Billing ledger", "Read invoices, refunds and payouts from the internal ledger"],
  ["Support macros", "Answer common tickets with the team’s saved replies"],
  ["Growth dashboards", "Pull signups, activation and retention from the warehouse"],
  ["Factory deploys", "Start, watch and roll back Software Factory deploys"],
  ["On-call roster", "See who is on call and page them"],
  ["Design tokens", "Read and update the design token catalogue"],
] as const

export const customId = (index: number) => `app_01M8DCVSTAPP${String(index).padStart(14, "0")}`

export async function customApps(count: number, ctx?: Ctx): Promise<AppInfo[]> {
  const body = await recorded<AppInfo>(`GET /apps/${ids.sentry}`)
  const apps = Array.from({ length: count }, (_unused, index): AppInfo => {
    const named = customNames[index % customNames.length]!
    const round = Math.floor(index / customNames.length)
    return {
      ...body,
      id: customId(index),
      slug: `${named[0].toLowerCase().replaceAll(" ", "-")}${round ? `-${round + 1}` : ""}`,
      organizationId: ids.organization,
      ownerSpaceId: spaces[index % spaces.length]!,
      name: round ? `${named[0]} ${round + 1}` : named[0],
      description: named[1],
      icon: null,
      skills: {},
      mcps: {
        [`${named[0].toLowerCase().split(" ")[0]}`]: {
          name: named[0],
          description: named[1],
          transport: { type: "remote", url: `https://mcp.example.com/${index}/mcp` },
          auth: { type: "none" },
        },
      },
      dependsOn: [],
    }
  })
  return ctx ? renamed(apps, ctx) : apps
}

export const ownApps = (apps: () => Promise<ReadonlyArray<AppInfo>>) => async (request: MockRequest) => {
  const body = await recorded<AppPage>(keys.connected)
  return paged(request, body, [...(await apps())])
}

export async function connectedApps(count: number, ctx: Ctx): Promise<AppInfo[]> {
  const body = await recorded<AppPage>(keys.connected)
  return renamed(many(body.items, count), ctx)
}

export type Accounts = "recorded" | "none" | "connected" | "expired"

export async function profiles(accounts: Accounts): Promise<AppProfilePage> {
  const body = await recorded<AppProfilePage>(keys.profiles)
  if (accounts === "none") return { ...body, items: [], total: 0 }
  if (accounts === "recorded") return body
  const items = body.items.map(
    (profile): AppProfileInfo => ({
      ...profile,
      items: profile.items.map((item) => ({
        ...item,
        status: accounts === "connected" ? "ok" : "reconnect",
      })),
    }),
  )
  return { ...body, items }
}

export const inspected: McpInspectionResult = {
  reachable: true,
  server: { name: "Internal tools", version: "1.4.0" },
  auth: { type: "none" },
  tools: [
    { name: "search_runbooks", description: "Find the runbook for an alert by name or service.", readOnly: true },
    { name: "get_runbook", description: "Read one runbook with its steps and owners.", readOnly: true },
    { name: "list_services", description: "List the services the runbooks cover.", readOnly: true },
    { name: "post_steps", description: "Post a runbook’s steps to a Slack channel.", readOnly: false },
    { name: "acknowledge_alert", description: "Acknowledge an alert on behalf of the on-call.", readOnly: false },
  ],
  readOnlyInferred: 0,
  source: "tools-list",
  problem: null,
}

export async function ready(play: Play, selector = "[data-app-row]") {
  await play.find(selector, 8000)
}

export async function holdToast(play: Play) {
  const toast = await play.find("[data-sonner-toast]", 6000)
  await play.hover(toast)
}

export async function chooseInMenu(play: Play, label: string) {
  const item = await play.find(`text=${label}`)
  await play.click(item)
}

const recordedApps: ReadonlyArray<string> = [
  ids.github,
  ids.figma,
  ids.sentry,
  ids.linear,
  ids.notion,
  ids.gmail,
  ids.stripe,
  ids.intercom,
  ids.vercel,
  ids.posthog,
]

export async function registryApp(idOrSlug: string): Promise<AppRegistryInfo | undefined> {
  return (await catalog()).find((app) => app.id === idOrSlug || app.slug === idOrSlug)
}

export const special = {
  bundle: customId(90),
  elsewhere: customId(91),
} as const

async function specialApps(): Promise<AppInfo[]> {
  const base = (await customApps(1))[0]!
  return [
    {
      ...base,
      id: special.bundle,
      slug: "engineering-toolkit",
      name: "Engineering toolkit",
      description: "GitHub, Linear and Sentry in one add",
      mcps: {},
      skills: {},
      dependsOn: ["github", "linear", "sentry"],
    },
    {
      ...base,
      id: special.elsewhere,
      slug: "priya-s-notes",
      name: "Research notes",
      description: "Search Priya’s research notes and reading list",
      ownerSpaceId: ids.priyaPersonal,
    },
  ]
}

export async function appInfo(idOrSlug: string): Promise<AppInfo | undefined> {
  if (recordedApps.includes(idOrSlug)) return recorded<AppInfo>(`GET /apps/${idOrSlug}`)
  const custom = [...(await customApps(12)), ...(await specialApps())].find(
    (app) => app.id === idOrSlug || app.slug === idOrSlug,
  )
  if (custom) return custom
  const listed = await registryApp(idOrSlug)
  if (!listed) return undefined
  if (recordedApps.includes(listed.id)) return recorded<AppInfo>(`GET /apps/${listed.id}`)
  const base = await recorded<AppInfo>(`GET /apps/${ids.sentry}`)
  const slugs = Object.keys(listed.listing.toolCounts)
  const servers = slugs.length > 0 ? slugs : [listed.slug]
  const plain = servers.find((slug) => !slug.endsWith("-managed"))
  return {
    ...base,
    id: listed.id,
    slug: listed.slug,
    name: listed.name,
    description: listed.description,
    icon: listed.icon,
    skills: {},
    mcps: Object.fromEntries(
      servers.map((slug) => [
        slug,
        slug.endsWith("-managed")
          ? {
              name: `${listed.name} (Ren credits)`,
              description: listed.description,
              transport: { type: "managed" as const, server: slug, ...(plain ? { replaces: plain } : {}) },
              auth: { type: "none" as const },
            }
          : {
              name: listed.name,
              description: listed.description,
              transport: { type: "remote" as const, url: `https://mcp.useren.ai/${slug}` },
              auth: { type: "oauth" as const, tokenEndpointAuth: "none" as const },
            },
      ]),
    ),
  }
}

const verbs = ["search", "get", "list", "create", "update", "delete", "comment_on", "archive", "export", "summarize"]
const nouns = ["issues", "projects", "pages", "documents", "users", "events", "reports", "files", "messages", "deals"]

export function toolsOf(app: AppRegistryInfo) {
  return Object.fromEntries(
    Object.entries(app.listing.toolCounts).map(([slug, count]) => [
      slug,
      Array.from({ length: count }, (_unused, index) => {
        const verb = verbs[index % verbs.length]!
        const noun = nouns[Math.floor(index / verbs.length) % nouns.length]!
        const managed = slug.endsWith("-managed")
        return {
          name: `${verb}_${noun}${index >= verbs.length * nouns.length ? `_${index}` : ""}`,
          description: `${verb.charAt(0).toUpperCase()}${verb.slice(1).replace("_", " ")} ${noun} in ${app.name}. Returns the matching ${noun} with their ids, owners and last update, newest first.`,
          readOnly: ["search", "get", "list", "export", "summarize"].includes(verb),
          ...(managed ? { price: { usd: index % 3 === 0 ? 0 : 0.002 * (index + 1), unit: "call" } } : {}),
        }
      }),
    ]),
  )
}

export function skillsOf(app: AppInfo) {
  return Object.fromEntries(
    Object.entries(app.skills).map(([slug, skill]) => [
      slug,
      skill.type === "content"
        ? {
            ...skill,
            instructions: `# ${slug}\n\n${skill.description}\n\n## Steps\n\n1. Read the file or board the user names.\n2. Check the layers and components it uses.\n3. Make the change, then describe what changed.\n\n\`\`\`ts\nawait use_figma({ file: "abc123", node: "12:34" })\n\`\`\`\n`,
          }
        : skill,
    ]),
  )
}

export function detailHandlers(options: { tools?: "loaded" | "failed" | "loading"; skills?: "loaded" | "failed" | "loading" } = {}) {
  return {
    "GET /app-registry/:idOrSlug/tools": async (request: MockRequest) => {
      if (options.tools === "loading") return pending
      if (options.tools === "failed") return fail(500, "The registry is unavailable.")
      const app = await registryApp(request.params["idOrSlug"] ?? "")
      return app ? toolsOf(app) : fail("NotFoundError", "No such app.")
    },
    "GET /app-registry/:idOrSlug": async (request: MockRequest) =>
      (await registryApp(request.params["idOrSlug"] ?? "")) ?? fail("NotFoundError", "No such app."),
    "GET /apps/:idOrSlug/skills": async (request: MockRequest) => {
      if (options.skills === "loading") return pending
      if (options.skills === "failed") return fail(500, "Skills are unavailable.")
      const app = await appInfo(request.params["idOrSlug"] ?? "")
      return app ? skillsOf(app) : fail("NotFoundError", "No such app.")
    },
    "GET /apps/:idOrSlug": async (request: MockRequest) =>
      (await appInfo(request.params["idOrSlug"] ?? "")) ?? fail("NotFoundError", "No such app."),
    "POST /mcp/inspect": inspected,
  }
}

export type Status = "recorded" | "connected" | "missing" | "expired"

const shapes = [
  { kind: "shared", allSpaces: false, spaces: [{ id: ids.engineering, name: "Engineering" }], hiddenSpaces: 0 },
  { kind: "private", allSpaces: false, spaces: [], hiddenSpaces: 0 },
  { kind: "shared", allSpaces: true, spaces: [], hiddenSpaces: 0 },
  {
    kind: "shared",
    allSpaces: false,
    spaces: [
      { id: ids.growth, name: "Growth" },
      { id: ids.support, name: "Support" },
      { id: ids.factory, name: "Software Factory" },
    ],
    hiddenSpaces: 2,
  },
  { kind: "shared", allSpaces: false, spaces: [], hiddenSpaces: 0 },
] as const

const accountNames = ["Engineering", "Mine", "Everyone", "Growth and Support", "Spare"] as const

export async function accountsFor(
  app: { id: string; slug: string; name: string },
  options: { count: number; status: Status; name?: string },
): Promise<AppProfileInfo[]> {
  const body = await recorded<AppProfilePage>(keys.profiles)
  const own = body.items.filter((profile) => profile.appId === app.id)
  const template = own[0] ?? body.items.find((profile) => profile.appId === ids.figma)!
  const made = Array.from({ length: options.count }, (_unused, index): AppProfileInfo => {
    const recordedOne = own[index]
    const look = shapes[index % shapes.length]!
    const base: AppProfileInfo = recordedOne ?? {
      ...template,
      id: `apf_01M8DCVSTPRF${String(index).padStart(14, "0")}`,
      appId: app.id,
      appSlug: app.slug,
      slug: `${app.slug}-${index + 1}`,
      name: `${app.name} · ${accountNames[index % accountNames.length]}${index >= accountNames.length ? ` ${index + 1}` : ""}`,
      kind: look.kind,
      userId: look.kind === "private" ? ids.me : null,
      allSpaces: look.allSpaces,
      spaces: [...look.spaces],
      hiddenSpaces: look.hiddenSpaces,
      items: template.items.map((item) => ({ ...item, name: app.name })),
    }
    const status = options.status
    return {
      ...base,
      ...(index === 0 && options.name !== undefined ? { name: options.name } : {}),
      items:
        status === "recorded"
          ? base.items
          : base.items.map((item) => ({
              ...item,
              status: status === "connected" ? "ok" : status === "expired" ? "reconnect" : "missing",
            })),
    }
  })
  return made
}

export async function profilesWith(appProfiles: ReadonlyArray<AppProfileInfo>, appId: string): Promise<AppProfilePage> {
  const body = await recorded<AppProfilePage>(keys.profiles)
  const items = [...body.items.filter((profile) => profile.appId !== appId), ...appProfiles]
  return { ...body, items, total: items.length }
}

const loadedApps = new Map<string, Promise<CatalogApp | undefined>>()

async function catalogApp(idOrSlug: string): Promise<CatalogApp | undefined> {
  const [found, listed] = await Promise.all([appInfo(idOrSlug), registryApp(idOrSlug)])
  if (!found && !listed) return undefined
  if (!found) return listed ? Apps.fromRegistry(listed) : undefined
  return { ...Apps.fromApp(found), listing: listed?.listing ?? null }
}

export function useCatalogApp(idOrSlug: string): CatalogApp {
  const existing = loadedApps.get(idOrSlug) ?? catalogApp(idOrSlug)
  loadedApps.set(idOrSlug, existing)
  const app = use(existing)
  if (!app) throw new Error(`No app ${idOrSlug} in the fixtures`)
  return app
}

const loadedAccounts = new Map<string, Promise<AppProfileInfo[]>>()

export function useAccounts(
  app: { id: string; slug: string; name: string },
  options: { count: number; status: Status; name?: string },
): AppProfileInfo[] {
  const key = JSON.stringify([app.id, app.name, options])
  const existing = loadedAccounts.get(key) ?? accountsFor(app, options)
  loadedAccounts.set(key, existing)
  return use(existing)
}
