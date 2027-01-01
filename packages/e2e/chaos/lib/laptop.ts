export * as Laptop from "./laptop.js"

import { TestBundles } from "@ren/core/testing"
import { Auth } from "@ren/schema/auth"
import { Bundle } from "@ren/schema/bundle"
import { Device } from "@ren/schema/device"
import { TestLaptop } from "@ren/server/testing"
import { Effect, Exit, Schema, Scope } from "effect"
import { mkdtemp, realpath, rm } from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { root, type ProcessStack } from "./process-stack.js"
import { Wait } from "./wait.js"

export interface Laptop {
  readonly id: Device.ID
  readonly name: string
  readonly home: string
  readonly chats: string
  readonly token: () => Promise<string>
  readonly screen: () => string
  // oxlint-disable-next-line ren/no-comments -- The position after the text, for the next search.
  readonly sees: (text: string, after?: number) => Promise<number>
  // oxlint-disable-next-line ren/no-comments -- Kills the program. `ren device connect` starts it again.
  readonly crash: () => Promise<void>
  readonly isRunning: () => boolean
  readonly stop: () => Promise<void>
}

const Me = Schema.Struct({ organization: Schema.Struct({ id: Auth.OrganizationID }) })

const Stored = Schema.fromJsonString(Schema.Struct({ deviceId: Device.ID, deviceToken: Schema.String }))

const Approved = Schema.Struct({ id: Device.ID, name: Schema.String })

// oxlint-disable-next-line ren/no-comments -- The relay of the server, and a bucket with the program for this computer, as a deploy leaves it.
export const environment = async () => {
  const scope = Scope.makeUnsafe()
  const stop = () => Effect.runPromise(Scope.close(scope, Exit.void))
  try {
    const bucket = await Effect.runPromise(TestBundles.bucket.pipe(Scope.provide(scope)))
    // oxlint-disable-next-line ren/no-comments -- A Ren with a bucket starts no brain without a whole release in it. The machines of this stack run the checkout, so they download nothing.
    await Effect.runPromise(
      bucket.publish(Bundle.kinds.map((kind) => ({ kind, version: "1".repeat(16), sha256: "a".repeat(64) }))),
    )
    await TestLaptop.publish(bucket, { run: 1 })
    const env: Record<string, string> = { DEVICE_RELAY: "server", ...bucket.config }
    return { env, stop }
  } catch (error) {
    await stop()
    throw error
  }
}

export const homeOf = async (stack: ProcessStack.Instance) => {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "ren-chaos-laptop-")))
  stack.defer(() => rm(home, { recursive: true, force: true }))
  return home
}

export const organizationOf = async (stack: ProcessStack.Instance) => {
  const answer = await fetch(`${stack.publicLink.url}/me`, { headers: stack.login })
  return Schema.decodeUnknownSync(Me)(await answer.json()).organization.id
}

export const share = async (stack: ProcessStack.Instance, id: Device.ID, spaceIds: ReadonlyArray<string>) => {
  const answer = await fetch(`${stack.publicLink.url}/devices/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json", ...stack.browser },
    body: JSON.stringify({ spaceIds }),
  })
  if (!answer.ok) throw new Error(`The device was not shared: ${answer.status} ${await answer.text()}`)
}

// oxlint-disable-next-line ren/no-comments -- The computer loses its line to Ren until `comesBack`, or until the test ends in any way. The brains keep theirs.
export const goesOffline = async (stack: ProcessStack.Instance, laptop: Laptop) => {
  const release = () => stack.publicLink.refuse(false)
  const before = laptop.screen().length
  stack.publicLink.refuse(true)
  stack.publicLink.cut()
  const lost = await laptop.sees("○ Connection lost", before).catch((error: unknown) => {
    release()
    throw error
  })
  return {
    comesBack: async () => {
      release()
      await laptop.sees("● Connected", lost)
    },
    [Symbol.dispose]: release,
  }
}

const Consent = Schema.Struct({ url: Schema.String })

const Credentials = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Struct({ accessToken: Schema.String })))

// oxlint-disable-next-line ren/no-comments -- A real `ren login` on the computer, with the consent that the person gives in the browser. It returns the token that every program there can read.
export const signIn = async (stack: ProcessStack.Instance, home: string) => {
  const url = stack.publicLink.url
  const child = Bun.spawn([process.execPath, path.join(root, "packages/cli/src/index.ts"), "login", "--no-browser"], {
    env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), REN_URL: url },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  })
  stack.defer(() => child.kill("SIGKILL"))
  const said = { text: "" }
  const read = async (stream: ReadableStream<Uint8Array>) => {
    const decoder = new TextDecoder()
    for await (const chunk of stream) said.text += decoder.decode(chunk, { stream: true })
  }
  const output = Promise.all([read(child.stdout), read(child.stderr)])
  const page = await Wait.until(
    "the address of the sign-in",
    30_000,
    () => /http\S+\/authorize\?\S+/u.exec(said.text)?.[0],
    () => said.text,
  )
  const asked = await fetch(page, { headers: stack.browser, redirect: "manual" })
  const query = new URL(asked.headers.get("location") ?? "", url).search.slice(1)
  const agreed = await fetch(`${url}/auth/oauth2/consent`, {
    method: "POST",
    headers: {
      ...stack.browser,
      "content-type": "application/json",
      [Auth.consentOrganizationHeader]: await organizationOf(stack),
    },
    body: JSON.stringify({ accept: true, oauth_query: query }),
  })
  await fetch(Schema.decodeUnknownSync(Consent)(await agreed.json()).url)
  const code = await Wait.deadline("ren login to end", 30_000, child.exited, () => said.text)
  await output
  if (code !== 0) throw new Error(`ren login ended with ${code}: ${said.text}`)
  const stored = await Bun.file(path.join(home, ".config", "ren", "credentials.json")).text()
  const token = Schema.decodeUnknownSync(Credentials)(stored)[new URL(url).origin]?.accessToken
  if (!token) throw new Error("ren login stored no token for this Ren")
  return token
}

// oxlint-disable-next-line ren/no-comments -- Connects one computer as a person does: the command in a terminal, the approval on the page of Ren, and the answer in the terminal.
export const connect = async (
  stack: ProcessStack.Instance,
  options: { readonly spaceIds?: ReadonlyArray<string> } = {},
): Promise<Laptop> => {
  const home = await homeOf(stack)
  const url = stack.publicLink.url
  const terminal = TestLaptop.openTerminal({ url, home })
  const stop = async () => {
    if (terminal.child.exitCode === null) terminal.type("\u0003")
    const isEnded = terminal.child.exited.then(() => true)
    await Wait.deadline("ren device connect to end", 15_000, isEnded).catch(() => terminal.child.kill("SIGKILL"))
    await terminal.child.exited
    for (const pid of TestLaptop.programsOf(home)) process.kill(pid, "SIGKILL")
    await Wait.until("the program to be gone", 10_000, () =>
      TestLaptop.programsOf(home).length === 0 ? true : undefined,
    )
  }
  stack.defer(stop)
  const approval = await TestLaptop.approve({
    url,
    code: await TestLaptop.codeOf(terminal),
    headers: stack.browser,
    organizationId: await organizationOf(stack),
  })
  if (!approval.ok) throw new Error(`The computer was not approved: ${approval.status} ${await approval.text()}`)
  const device = Schema.decodeUnknownSync(Approved)(await approval.json())
  await share(stack, device.id, options.spaceIds ?? [stack.spaceId])
  await TestLaptop.confirm(terminal)
  return {
    id: device.id,
    name: device.name,
    home,
    chats: path.join(home, ".ren", "chats"),
    token: async () =>
      Schema.decodeUnknownSync(Stored)(await Bun.file(path.join(home, ".ren", "device.json")).text()).deviceToken,
    screen: terminal.screen,
    sees: terminal.sees,
    crash: async () => {
      const running = TestLaptop.programsOf(home)
      if (running.length === 0) throw new Error("The program does not run")
      for (const pid of running) process.kill(pid, "SIGKILL")
      await Wait.until("the program to be gone", 10_000, () =>
        TestLaptop.programsOf(home).some((pid) => running.includes(pid)) ? undefined : true,
      )
    },
    isRunning: () => terminal.child.exitCode === null && TestLaptop.programsOf(home).length > 0,
    stop,
  }
}
