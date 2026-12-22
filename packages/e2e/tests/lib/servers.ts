import { expect } from "@playwright/test"
import type { APIRequestContext, Page } from "@playwright/test"
import { Ren } from "@ren/client"
import { Schema } from "effect"
import { ports } from "./env.js"

export const password = "correct horse battery"

export const serverURL = `http://127.0.0.1:${ports.server}`
export const appOrigin = `http://127.0.0.1:${ports.app}`
export const mailboxURL = `http://127.0.0.1:${ports.mailbox}`

export const client = async (request: APIRequestContext) => {
  const cookie = (await request.storageState()).cookies.map((entry) => `${entry.name}=${entry.value}`).join("; ")
  return Ren.make({ baseUrl: serverURL, headers: { cookie } })
}

export async function hold(page: Page, matches: (url: URL) => boolean) {
  const gate = Promise.withResolvers<void>()
  await page.route(matches, async (route) => {
    await gate.promise
    await route.continue()
  })
  return gate.resolve
}

export const uniqueEmail = (label: string) => `${label}-${crypto.randomUUID()}@example.com`

export async function lastEmail(request: APIRequestContext, to: string, includes: string) {
  let text = ""
  await expect
    .poll(async () => {
      const response = await request.get(`${mailboxURL}/?to=${encodeURIComponent(to)}`)
      text = response.ok() ? await response.text() : ""
      return text.includes(includes)
    })
    .toBe(true)
  return text
}

export async function emailedCode(request: APIRequestContext, to: string) {
  const code = /\b(\d{6}) is your Ren/.exec(await lastEmail(request, to, "is your Ren"))?.[1]
  if (code === undefined) throw new Error(`No code emailed to ${to}`)
  return code
}

export async function emailedLink(request: APIRequestContext, to: string, includes: string) {
  const link = (await lastEmail(request, to, includes))
    .split(/\s+/)
    .find((word) => word.startsWith("http") && word.includes(includes))
  if (link === undefined) throw new Error(`No link with ${includes} emailed to ${to}`)
  return new URL(link)
}

export async function createUser(request: APIRequestContext, input: { name: string; email: string; verify?: boolean }) {
  const headers = { origin: appOrigin }
  const signUp = await request.post(`${serverURL}/auth/sign-up/email`, { headers, data: { ...input, password } })
  expect(signUp.ok()).toBe(true)
  if (input.verify === false) return
  const verify = await request.post(`${serverURL}/auth/email-otp/verify-email`, {
    headers,
    data: { email: input.email, otp: await emailedCode(request, input.email) },
  })
  expect(verify.ok()).toBe(true)
}

export async function signIn(request: APIRequestContext, input: { email: string; password: string }) {
  return request.post(`${serverURL}/auth/sign-in/email`, { headers: { origin: appOrigin }, data: input })
}

export async function createOrganization(request: APIRequestContext, owner: { name: string }) {
  const company = `Acme${crypto.randomUUID().slice(0, 8)}`
  const email = `${owner.name.split(" ")[0]?.toLowerCase() ?? "owner"}@${company.toLowerCase()}.com`
  await createUser(request, { name: owner.name, email })
  return { organization: company, email }
}

export async function inviteMember(request: APIRequestContext, email: string, role: "member" | "admin" = "member") {
  const invited = await request.post(`${serverURL}/auth/organization/invite-member`, {
    headers: { origin: appOrigin },
    data: { email, role },
  })
  expect(invited.ok()).toBe(true)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await invited.json()).id
}

export async function createSpace(request: APIRequestContext, name: string) {
  const created = await request.post(`${serverURL}/spaces`, { headers: { origin: appOrigin }, data: { name } })
  expect(created.ok()).toBe(true)
  return Schema.decodeUnknownSync(Schema.Struct({ id: Schema.String }))(await created.json()).id
}

export async function spaceNames(request: APIRequestContext) {
  const response = await request.get(`${serverURL}/spaces?page=1&pageSize=50`)
  expect(response.ok()).toBe(true)
  const page = Schema.Struct({ items: Schema.Array(Schema.Struct({ name: Schema.String })) })
  return Schema.decodeUnknownSync(page)(await response.json()).items.map((space) => space.name)
}

export async function organizationName(request: APIRequestContext) {
  const me = Schema.Struct({ organization: Schema.Struct({ name: Schema.String }) })
  return Schema.decodeUnknownSync(me)(await (await request.get(`${serverURL}/me`)).json()).organization.name
}

export async function addMember(
  owner: APIRequestContext,
  member: APIRequestContext,
  input: { name: string; email: string; role?: "member" | "admin" },
) {
  const invitationId = await inviteMember(owner, input.email, input.role)
  await createUser(member, { name: input.name, email: input.email })
  const accepted = await member.post(`${serverURL}/auth/organization/accept-invitation`, {
    headers: { origin: appOrigin },
    data: { invitationId },
  })
  expect(accepted.ok()).toBe(true)
}

export async function script(
  request: APIRequestContext,
  input: {
    readonly reply?: string
    readonly tools?: ReadonlyArray<{ readonly name: string; readonly input: unknown }>
    readonly status?: number
    readonly code?: string
    readonly headers?: Readonly<Record<string, string>>
  },
) {
  const response = await request.post(`${mailboxURL}/script`, { data: input })
  expect(response.ok()).toBe(true)
  return Schema.decodeUnknownSync(Schema.Struct({ marker: Schema.String }))(await response.json()).marker
}

export async function setFreeUsed(request: APIRequestContext, used: number) {
  const me = await request.get(`${serverURL}/me`)
  expect(me.ok()).toBe(true)
  const organizationId = Schema.decodeUnknownSync(
    Schema.Struct({ organization: Schema.Struct({ id: Schema.String }) }),
  )(await me.json()).organization.id
  const response = await request.post(`${mailboxURL}/free`, { data: { organizationId, used } })
  expect(response.ok()).toBe(true)
}
