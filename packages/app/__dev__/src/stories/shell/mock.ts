import type { SessionInfo, SpaceInfo } from "@ren/client"
import { fail, offline, pending, recorded, type MockRequest } from "../../kit/mock/fetch.js"
import { many, paged } from "../../kit/samples.js"

export const ids = {
  me: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC",
  organization: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  personal: "spc_01M8A7MYPVWGMA9JS92HH8JFEJ",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  growth: "spc_01M8BC4VS2E1BTKTDVAC5EYN72",
  support: "spc_01M8BC4VT9R2JRNHE02XKFH9MM",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  chat: "ses_01M8BEHYK7K898QET03YXT23GB",
} as const

export const spaceList = "GET /spaces?page=1&pageSize=100"
const chatList = "GET /sessions?createdBy=usr_01M8A7MYNSJVW4BMJ39W6H0WHC&origin=chat&page=1&pageSize=30"

interface SpacePage {
  items: SpaceInfo[]
  page: number
  pageSize: number
  total: number
}
interface SessionPage {
  items: SessionInfo[]
  page: number
  pageSize: number
  total: number
}
interface Me {
  user: { id: string; name: string; email: string; emailVerified: boolean; image: string | null }
  organization: { id: string; name: string; slug: string; logo: string | null }
}

export async function spacesOf(options: {
  joined: number
  name?: string | undefined
  others?: Partial<SpaceInfo> | undefined
}) {
  const body = await recorded<SpacePage>(spaceList)
  const joined = body.items.filter((space) => space.membershipId !== null)
  const personal = joined.filter((space) => space.kind === "private")
  const shared = joined.filter((space) => space.kind !== "private")
  const list = [...personal, ...many(shared, Math.max(0, options.joined - personal.length))].slice(0, options.joined)
  const renamed = list.map((space, index) => ({
    ...space,
    ...(index === 0 ? {} : options.others),
    ...(index === 2 && options.name !== undefined ? { name: options.name } : {}),
  }))
  const items = [...renamed, ...body.items.filter((space) => space.membershipId === null)]
  return { ...body, items, total: items.length }
}

export async function chatsOf(
  request: MockRequest,
  options: { count: number; title?: string | undefined; busy: boolean },
) {
  const body = await recorded<SessionPage>(chatList)
  const items = many(body.items, options.count).map((chat, index) => ({
    ...chat,
    ...(options.title !== undefined && index % 3 === 0 ? { title: options.title } : {}),
    ...(options.busy && (index === 1 || index === 4) ? { status: "busy" as const } : {}),
  }))
  return paged(request, body, items)
}

export const sessionsHandler =
  (options: {
    data: "loaded" | "loading" | "failed" | "offline"
    count: number
    title?: string | undefined
    busy?: boolean
  }) =>
  (request: MockRequest) => {
    if (options.data === "loading") return pending
    if (options.data === "failed") return fail(500, "Chats are unavailable right now.")
    if (options.data === "offline") return offline()
    if (request.query.get("status") === "busy" && !options.busy) {
      return { items: [], page: 1, pageSize: 30, total: 0 }
    }
    return chatsOf(request, { count: options.count, title: options.title, busy: options.busy ?? false })
  }

export const meHandler = (options: { name?: string | undefined; organization?: string | undefined }) => async () => {
  const me = await recorded<Me>("GET /me")
  return {
    user: { ...me.user, ...(options.name !== undefined ? { name: options.name } : {}) },
    organization: {
      ...me.organization,
      ...(options.organization !== undefined ? { name: options.organization } : {}),
    },
  }
}

export const organizationsHandler = (options: { count: number; organization?: string | undefined }) => async () => {
  const me = await recorded<Me>("GET /me")
  const names = ["Example", "Northwind Labs", "Acme Robotics", "Globex", "Initech", "Umbrella Research"]
  return Array.from({ length: Math.max(1, options.count) }, (_unused, index) => ({
    id: index === 0 ? me.organization.id : `org_01M8A7MYPCES7RAD7Z00PF2V${String(index).padStart(2, "0")}`,
    name: index === 0 ? (options.organization ?? me.organization.name) : (names[index % names.length] ?? "Org"),
    slug: index === 0 ? me.organization.slug : `org-${index}`,
    logo: index === 0 ? me.organization.logo : null,
    createdAt: "2026-11-25T20:51:40.880Z",
    metadata: null,
  }))
}
