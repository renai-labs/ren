// oxlint-disable-next-line ren/no-comments -- The steps of self-host/setup.sh that need Ren's code. It runs them in the ren-server image, so the machine needs no Bun: `secrets` prints new secrets for .env; `owner` reads an email and a password, one per line, and makes the first account.
import { Auth } from "@ren/schema/auth"
import { Signature } from "@ren/schema/signature"
import { SQL } from "bun"
import { Effect, Schema } from "effect"

const random = (length: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(length))).toString("base64url")

const fail = (line: string): never => {
  process.stderr.write(`${line}\n`)
  process.exit(1)
}

const signingKeys = (id: string) =>
  Effect.map(Signature.generate(id), (pair) => Schema.encodeSync(Signature.PrivateKeys)([pair.privateKey]))

const secrets = async () => {
  const keys = await Effect.runPromise(
    Effect.all({ brain: signingKeys("self-host-brain-1"), environment: signingKeys("self-host-environment-1") }),
  )
  process.stdout.write(
    [
      `BETTER_AUTH_SECRET=${random(32)}`,
      `ENVELOPE_KEYS='${JSON.stringify([{ id: "local:self-host-1", key: random(32) }])}'`,
      `BRAIN_KEYS='${keys.brain}'`,
      `ENVIRONMENT_KEYS='${keys.environment}'`,
      `POSTGRES_PASSWORD=${random(24)}`,
      `DRIVE_ACCESS_KEY_ID=ren${random(9)}`,
      `DRIVE_SECRET_ACCESS_KEY=${random(32)}`,
      `LITELLM_MASTER_KEY=sk-${random(32)}`,
      "",
    ].join("\n"),
  )
}

// oxlint-disable-next-line ren/no-comments -- Signs up the first person and marks the email as verified, since nobody else can verify it yet; Ren makes their organization at their first sign-in. Later people sign up and verify as usual.
const owner = async () => {
  const lines = (await Bun.stdin.text()).split("\n")
  const email = Auth.normalizeEmail(lines.at(0) ?? "")
  const password = lines.at(1) ?? ""
  if (password.length < 8) return fail("The password needs 8 characters or more.")
  const url = process.env.BETTER_AUTH_URL ?? fail("BETTER_AUTH_URL is not set")
  const signUp = await fetch("http://127.0.0.1:4100/auth/sign-up/email", {
    method: "POST",
    headers: { origin: url, "content-type": "application/json" },
    body: JSON.stringify({ email, password, name: email.split("@").at(0) ?? email }),
  })
  if (!signUp.ok) return fail(`Ren refused the first account: ${signUp.status} ${await signUp.text()}`)
  const sql = new SQL(process.env.DATABASE_URL ?? fail("DATABASE_URL is not set"))
  await sql`update "user" set email_verified = true where email = ${email}`
  await sql.close()
  process.stdout.write(`Ren runs at ${url}. Sign in as ${email}.\n`)
}

const steps: Readonly<Record<string, () => Promise<unknown>>> = { secrets, owner }
const step = steps[process.argv[2] ?? ""]
if (!step) fail("usage: bun self-host.ts secrets | owner")
else await step()
