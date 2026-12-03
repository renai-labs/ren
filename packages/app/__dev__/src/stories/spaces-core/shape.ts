import type { SpaceInfo } from "@ren/client"
import { recorded } from "../../kit/mock/fetch.js"
import type { Play } from "../../kit/play.js"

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
  missing: "spc_01M8ZZZZZZZZZZZZZZZZZZZZZZ",
  chat: "ses_01M8BEHYK7K898QET03YXT23GB",
  reviewer: "agt_01M8BC9XYKQPYF2ZQ3J09PG9KD",
} as const

export const keys = {
  spaces: "GET /spaces?page=1&pageSize=100",
  space: (id: string) => `GET /spaces/${id}`,
} as const

export const fakeId = (prefix: string, index: number) => `${prefix}_01M8CS${String(index).padStart(20, "0")}`

export interface SpacePage {
  items: SpaceInfo[]
  page: number
  pageSize: number
  total: number
}

export const recordedSpaces = () => recorded<SpacePage>(keys.spaces)

export const spaceById = async (id: string) =>
  id === ids.missing ? undefined : (await recordedSpaces()).items.find((space) => space.id === id)

export type Access = "member" | "join" | "ask" | "requested" | "closed" | "private"

export const withAccess = (space: SpaceInfo, access: Access): SpaceInfo =>
  access === "member"
    ? space
    : {
        ...space,
        kind: access === "private" ? "private" : "shared",
        membershipId: null,
        canUpdate: false,
        canAddMember: false,
        canRemoveMember: false,
        canJoin: access === "join",
        canRequestJoin: access === "ask" || access === "requested",
        joinRequestId: access === "requested" ? fakeId("sjr", 1) : null,
      }

export async function holdToast(play: Play) {
  const toast = await play.find("[data-sonner-toast]", 6000)
  await play.hover(toast)
}

export const byText = (selector: string, label: string) =>
  [...document.querySelectorAll<HTMLElement>(selector)].find(
    (each) => (each.textContent ?? "").trim() === label || each.getAttribute("aria-label") === label,
  )

export async function clickWhere(play: Play, selector: string, label: string, timeout = 6000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const found = byText(selector, label)
    if (found) return play.click(found)
    await play.wait(80)
  }
  throw new Error(`play: no ${selector} labelled “${label}”`)
}

export async function chooseInMenu(play: Play, label: string) {
  await play.find("[role=menu]")
  await play.wait(350)
  await clickWhere(play, "[role=menu] [role=menuitem], [role=menu] [role=menuitemradio]", label)
}
