export * as RelayDeploy from "./relay-deploy.js"

import { DeviceApi } from "@ren/hand-api/device-api"
import { Device } from "@ren/schema/device"
import { Signature } from "@ren/schema/signature"
import { Option, Schema } from "effect"
import { dirname, join } from "node:path"

const root = join(import.meta.dir, "..")

export const wrangler = ["node", join(root, "node_modules/wrangler/wrangler-dist/cli.js")] as const

export interface Variables {
  readonly HAND_PUBLIC_KEYS: string
  readonly REN_URL: string
}

export const urlIn = (env: Readonly<Record<string, string | undefined>>, name: string) => {
  const value = env[name]?.replace(/\/$/u, "") ?? ""
  if (!URL.canParse(value)) throw new Error(`${name} is not a URL`)
  return value
}

const Keys = Schema.decodeUnknownOption(DeviceApi.PublicKeys)

// oxlint-disable-next-line ren/no-comments -- Ren says which keys it signs with, so the relay always has the same ones.
export const variables = async (renUrl: string): Promise<Variables> => {
  const response = await fetch(`${renUrl}/device/public-keys`, { signal: AbortSignal.timeout(30_000) })
  const keys = Keys(await response.json().catch(() => undefined))
  if (Option.isNone(keys)) throw new Error(`Ren did not give its public keys: status ${response.status}`)
  return { HAND_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)(keys.value), REN_URL: renUrl }
}

export interface Built {
  readonly config: string
  readonly version: string
}

export const build = async (out: string, variables: Variables): Promise<Built> => {
  await Bun.$`${wrangler} deploy --dry-run --minify --outdir ${out}`
    .cwd(root)
    .env({ ...process.env, WRANGLER_SEND_METRICS: "false" })
    .quiet()
  const committed = Schema.decodeUnknownSync(Schema.Record(Schema.String, Schema.Unknown))(
    Bun.JSONC.parse(await Bun.file(join(root, "wrangler.jsonc")).text()),
  )
  const config = JSON.stringify({ ...committed, main: "worker.js", no_bundle: true, vars: variables })
  await Bun.write(join(out, "wrangler.json"), config)
  const version = new Bun.CryptoHasher("sha256")
    .update(await Bun.file(join(out, "worker.js")).bytes())
    .update(config)
    .digest("hex")
    .slice(0, 20)
  return { config: join(out, "wrangler.json"), version }
}

const Live = Schema.fromJsonString(
  Schema.Struct({ versions: Schema.NonEmptyArray(Schema.Struct({ version_id: Schema.String })) }),
)

const Version = Schema.fromJsonString(
  Schema.Struct({ annotations: Schema.Struct({ "workers/tag": Schema.optionalKey(Schema.String) }) }),
)

// oxlint-disable-next-line ren/no-comments -- Cloudflare's code for a worker that does not exist.
const isMissing = (output: string) => output.includes("[code: 10007]")

// oxlint-disable-next-line ren/no-comments -- None when nothing is live. When Cloudflare does not say it, this fails: a deploy without need closes lines.
const liveVersion = async (command: ReadonlyArray<string>, config: string) => {
  const ask = async (...input: ReadonlyArray<string>) => {
    const asked = await Bun.$`${command} ${input} --json --config ${config}`.cwd(dirname(config)).quiet().nothrow()
    const said = `${asked.stdout.toString()}${asked.stderr.toString()}`
    if (asked.exitCode === 0) return Option.some(asked.stdout.toString())
    if (isMissing(said)) return Option.none()
    throw new Error(`Cloudflare did not say which version is live:\n${said}`)
  }
  const status = await ask("deployments", "status")
  if (Option.isNone(status)) return Option.none()
  const [live, ...others] = Schema.decodeUnknownSync(Live)(status.value).versions
  if (others.length > 0) return Option.none()
  const version = Option.getOrElse(await ask("versions", "view", live.version_id), () => "")
  return Option.fromUndefinedOr(Schema.decodeUnknownSync(Version)(version).annotations["workers/tag"])
}

// oxlint-disable-next-line ren/no-comments -- A deploy closes the line of each computer that is in use, so the same worker is not deployed again. It runs beside the built files, because Wrangler reads the .env files of the folder it starts in.
export const publish = async (built: Built, command: ReadonlyArray<string> = wrangler) => {
  if (Option.contains(await liveVersion(command, built.config), built.version)) return "unchanged"
  await Bun.$`${command} deploy --config ${built.config} --tag ${built.version}`.cwd(dirname(built.config))
  return "deployed"
}

const tries = 24

const againAfterMs = 5000

const Refusal = Schema.Struct({ _tag: Schema.Literal("UnauthorizedError") })

// oxlint-disable-next-line ren/no-comments -- A relay refuses a caller without a token. It answers so only when its address is right and it can read its keys.
export const refusesStrangers = async (url: string, wait: (ms: number) => Promise<unknown> = Bun.sleep) => {
  const attempt = async (left: number): Promise<boolean> => {
    const isRefused = await fetch(`${url}/devices/${Device.ID.create()}/v1/rpc`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    })
      .then(async (response) => response.status === 401 && Schema.is(Refusal)(await response.json()))
      .catch(() => false)
    if (isRefused || left === 1) return isRefused
    await wait(againAfterMs)
    return attempt(left - 1)
  }
  return attempt(tries)
}
