// oxlint-disable-next-line ren/no-comments -- The steps of self-host/setup.sh, in its folder: `check` (changes nothing), `env` (makes .env and asks for a model key), `owner` (makes the first account).
import { Auth } from "@ren/schema/auth"
import { Signature } from "@ren/schema/signature"
import { Effect, Schema } from "effect"
import { createServer } from "node:net"
import { createInterface } from "node:readline/promises"

const envFile = ".env"

const random = (length: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(length))).toString("base64url")

const say = (line: string) => process.stdout.write(`${line}\n`)

const fail = (line: string): never => {
  process.stderr.write(`${line}\n`)
  process.exit(1)
}

const readEnv = async () =>
  new Map(
    (await Bun.file(envFile).text()).split("\n").flatMap((line) => {
      const match = /^([A-Z0-9_]+)=(.*)$/u.exec(line)
      return match?.[1] ? [[match[1], (match[2] ?? "").replace(/^'(.*)'$/u, "$1")] as const] : []
    }),
  )

const setEnv = async (name: string, value: string) => {
  const lines = (await Bun.file(envFile).text()).split("\n")
  const kept = lines.some((line) => line.startsWith(`${name}=`))
    ? lines.map((line) => (line.startsWith(`${name}=`) ? `${name}=${value}` : line))
    : [...lines.filter((line) => line !== ""), `${name}=${value}`, ""]
  await Bun.write(envFile, kept.join("\n"))
}

const ask = async (question: string, options: { readonly hidden?: boolean } = {}) => {
  if (!process.stdin.isTTY) return fail(`${question}: no terminal to ask on; set it in .env`)
  const prompt = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  const muted = options.hidden === true
  // oxlint-disable-next-line ren/no-comments -- Echo nothing of a secret: readline writes each typed character through _writeToOutput.
  if (muted) Object.assign(prompt, { _writeToOutput: () => {} })
  const answer = await prompt.question(`${question}: `)
  prompt.close()
  if (muted) say("")
  return answer.trim()
}

const isFree = (port: number) =>
  new Promise<boolean>((resolve) => {
    const server = createServer()
    server.once("error", () => resolve(false))
    server.listen(port, () => server.close(() => resolve(true)))
  })

const run = async (command: ReadonlyArray<string>) => {
  const child = Bun.spawn([...command], { stdout: "pipe", stderr: "pipe" })
  const output = await new Response(child.stdout).text()
  return { ok: (await child.exited) === 0, output: output.trim() }
}

const gib = 1024 ** 3

// oxlint-disable-next-line ren/no-comments -- What Ren needs of this machine. Docker's own disk counts, not only this machine's: on macOS Docker keeps images in its VM.
const check = async () => {
  const env = (await Bun.file(envFile).exists()) ? await readEnv() : new Map<string, string>()
  const docker = await run(["docker", "info", "--format", "{{.MemTotal}} {{.Architecture}}"])
  const compose = await run(["docker", "compose", "version", "--short"])
  const disk = docker.ok
    ? await run(["docker", "run", "--rm", "alpine:3.22", "df", "-k", "/"])
    : { ok: false, output: "" }
  const freeKib = Number(disk.output.split("\n").at(1)?.split(/\s+/u).at(3) ?? 0)
  const memory = Number(docker.output.split(" ").at(0) ?? 0)
  const ports = [Number(env.get("REN_PORT") || 8080), Number(env.get("REN_HTTPS_PORT") || 8443)]
  const running = (await run(["docker", "compose", "ps", "--quiet", "web"])).output !== ""
  const results = [
    { name: "Docker runs", ok: docker.ok, detail: docker.ok ? docker.output.split(" ").at(1) : "start Docker" },
    { name: "Docker Compose v2", ok: compose.ok, detail: compose.ok ? compose.output : "install Docker Compose" },
    { name: "Docker memory ≥ 4 GiB", ok: memory >= 4 * gib * 0.95, detail: `${(memory / gib).toFixed(1)} GiB` },
    {
      name: "Docker disk ≥ 10 GiB free (20 GiB for a first install)",
      ok: (freeKib * 1024) / gib >= 10,
      warn: (freeKib * 1024) / gib < 20,
      detail: `${((freeKib * 1024) / gib).toFixed(1)} GiB; docker system df shows what to remove`,
    },
    ...(await Promise.all(
      ports.map(async (port) => ({
        name: `port ${port} free`,
        ok: running || (await isFree(port)),
        detail: running ? "Ren holds it" : "",
      })),
    )),
  ]
  say(
    results
      .map((result) => {
        const warned = "warn" in result && result.warn ? "warn" : "ok  "
        const level = result.ok ? warned : "FAIL"
        return `${level}  ${result.name}${result.detail ? `: ${result.detail}` : ""}`
      })
      .join("\n"),
  )
  say("")
  say(`Plan: ${(await Bun.file(envFile).exists()) ? "keep .env" : "make .env with new secrets"}, build the images`)
  say("(ren-machine, ren-server, ren-web, ren-egress), start 8 services, make the first account.")
  if (results.some((result) => !result.ok)) process.exit(1)
}

const signingKeys = (id: string) =>
  Effect.map(Signature.generate(id), (pair) => Schema.encodeSync(Signature.PrivateKeys)([pair.privateKey]))

const keyNames = [
  { prefix: "sk-ant-", name: "ANTHROPIC_API_KEY" },
  { prefix: "sk-or-", name: "OPENROUTER_API_KEY" },
  { prefix: "sk-", name: "OPENAI_API_KEY" },
] as const

// oxlint-disable-next-line ren/no-comments -- Makes .env with new secrets once, then asks for a model key until .env has one. The key's prefix names its provider.
const env = async () => {
  if (!(await Bun.file(envFile).exists())) {
    const keys = await Effect.runPromise(
      Effect.all({ brain: signingKeys("self-host-brain-1"), environment: signingKeys("self-host-environment-1") }),
    )
    const secrets = [
      `BETTER_AUTH_SECRET=${random(32)}`,
      `ENVELOPE_KEYS='${JSON.stringify([{ id: "local:self-host-1", key: random(32) }])}'`,
      `BRAIN_KEYS='${keys.brain}'`,
      `ENVIRONMENT_KEYS='${keys.environment}'`,
      `POSTGRES_PASSWORD=${random(24)}`,
      `DRIVE_ACCESS_KEY_ID=ren${random(9)}`,
      `DRIVE_SECRET_ACCESS_KEY=${random(32)}`,
      `LITELLM_MASTER_KEY=sk-${random(32)}`,
    ]
    await Bun.write(envFile, `${await Bun.file(".env.example").text()}${secrets.join("\n")}\n`)
    await Bun.$`chmod 600 ${envFile}`
    say("Made .env with new secrets.")
  }
  const current = await readEnv()
  if (keyNames.some((key) => current.get(key.name))) return
  const key = await ask("Paste an Anthropic, OpenAI or OpenRouter API key", { hidden: true })
  const found = keyNames.find((each) => key.startsWith(each.prefix))
  if (!found) return fail("That is not an Anthropic (sk-ant-), OpenRouter (sk-or-) or OpenAI (sk-) key.")
  await setEnv(found.name, key)
  say(`Saved ${found.name} in .env.`)
}

// oxlint-disable-next-line ren/no-comments -- Signs up the first person and marks the email as verified, since nobody else can verify it yet; Ren makes their organization at their first sign-in. Later people sign up and verify as usual.
const owner = async (): Promise<void> => {
  const exec = (command: ReadonlyArray<string>) => run(["docker", "compose", "exec", "-T", ...command])
  const psql = (sql: string) => exec(["postgres", "psql", "-U", "ren", "-d", "ren", "-tAc", sql])
  const people = await psql(`select count(*) from "user"`)
  if (!people.ok) return fail(`Could not read Ren's database: ${people.output}`)
  const url = (await readEnv()).get("REN_PUBLIC_URL") || "http://localhost:8080"
  if (Number(people.output) > 0) {
    say(`Ren runs at ${url}.`)
    return
  }
  const email = Auth.normalizeEmail(process.env.REN_OWNER_EMAIL ?? (await ask("Your email, for the first account")))
  const password = process.env.REN_OWNER_PASSWORD ?? (await ask("A password, 8 characters or more", { hidden: true }))
  if (password.length < 8) return fail("The password needs 8 characters or more.")
  const body = JSON.stringify({ email, password, name: email.split("@").at(0) ?? email })
  const signUp = await exec([
    "server",
    "bun",
    "-e",
    `const r = await fetch("http://127.0.0.1:4100/auth/sign-up/email", { method: "POST", headers: { origin: ${JSON.stringify(url)}, "content-type": "application/json" }, body: process.argv.at(-1) }); if (!r.ok) { console.error(r.status, await r.text()); process.exit(1) }`,
    body,
  ])
  if (!signUp.ok) return fail(`Ren refused the first account: ${signUp.output}`)
  const verified = await psql(`update "user" set email_verified = true where email = '${email.replaceAll("'", "''")}'`)
  if (!verified.ok) return fail(`Could not verify ${email}: ${verified.output}`)
  say(`Ren runs at ${url}. Sign in as ${email}.`)
}

const steps: Readonly<Record<string, () => Promise<unknown>>> = { check, env, owner }
const step = steps[process.argv[2] ?? ""]
if (!step) fail("usage: bun self-host.ts check | env | owner")
else await step()
