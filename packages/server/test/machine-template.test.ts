import { afterAll, describe, expect, test } from "bun:test"
import { call, makeApp, sessionCookie, signUp } from "./lib/app.js"

const app = makeApp()

afterAll(() => app.dispose())

describe("environment templates over HTTP", () => {
  test("a config the provider refuses is a 400 that names the field; a good one makes an environment template that a space can use as its hand", async () => {
    const cookie = sessionCookie(await signUp(app, "environments@gmail.com", "Ada"))
    const refused = await call(app, cookie, "POST", "/environment-templates", {
      name: "Python",
      provider: "docker",
      config: { cpus: 1 },
    })
    expect(refused.status).toBe(400)
    expect(await refused.json()).toMatchObject({ _tag: "InvalidRequestError", field: "config" })
    const made = await call(app, cookie, "POST", "/environment-templates", {
      name: "Python",
      provider: "docker",
      config: { image: "ren-executor:latest" },
    })
    expect(made.status).toBe(200)
    const template = await made.json()
    expect(template).toMatchObject({ provider: "docker", sessionsPerEnvironment: 8 })
    const spaces = await (await call(app, cookie, "GET", "/spaces")).json()
    const spaceId = spaces.items[0].id
    const updated = await call(app, cookie, "PATCH", `/spaces/${spaceId}`, {
      hand: { placement: "remote", environmentTemplateId: template.id },
    })
    expect(updated.status).toBe(200)
    expect(await updated.json()).toMatchObject({
      hand: { placement: "remote", environmentTemplateId: template.id, machineTemplateId: template.id },
      defaultHand: { placement: "remote", machineTemplateId: template.id },
    })
  })

  test("an app from before the machine names and a new one see the same template and providers", async () => {
    const cookie = sessionCookie(await signUp(app, "names@gmail.com", "Ada"))
    const made = await call(app, cookie, "POST", "/machine-templates", {
      name: "Python",
      provider: "docker",
      config: { image: "ren-executor:latest" },
      sessionsPerMachine: 3,
    })
    const template = await made.json()
    expect(template).toMatchObject({ sessionsPerMachine: 3, sessionsPerEnvironment: 3 })
    const read = async (path: string) => (await call(app, cookie, "GET", path)).json()
    expect(await read(`/environment-templates/${template.id}`)).toEqual(template)
    expect(await read("/environment-providers")).toEqual(await read("/machine-providers"))
    const changed = await call(app, cookie, "PATCH", `/environment-templates/${template.id}`, {
      sessionsPerEnvironment: 5,
    })
    expect(await changed.json()).toMatchObject({ sessionsPerMachine: 5 })
  })
})
