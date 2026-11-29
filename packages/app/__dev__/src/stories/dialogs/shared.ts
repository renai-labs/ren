import type { Play } from "../../kit/play.js"

export const ids = {
  me: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC",
  organization: "org_01M8A7MYPCES7RAD7Z00PF2VBV",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  personal: "spc_01M8A7MYPVWGMA9JS92HH8JFEJ",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  growth: "spc_01M8BC4VS2E1BTKTDVAC5EYN72",
  support: "spc_01M8BC4VT9R2JRNHE02XKFH9MM",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  reviewer: "agt_01M8BC9XYKQPYF2ZQ3J09PG9KD",
  planner: "agt_01M8BC9TRTS917NKGKRRB4NGA5",
  task: "tsk_01M8BCE9P8B2MGYB8YW39R1WY6",
} as const

export async function holdToast(play: Play) {
  const toast = await play.find("[data-sonner-toast]", 6000)
  await play.hover(toast)
}

export async function typeInto(play: Play, selector: string, value: string) {
  await play.find(selector)
  await play.type(value, selector)
}

export async function submit(play: Play, label: string) {
  const button = await play.find(`text=${label}`)
  await play.click(button)
}

export const nothing = () => undefined
