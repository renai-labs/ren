export * as RelayDeploy from "./relay-deploy.js"

import { Device } from "@ren/schema/device"
import { Signature } from "@ren/schema/signature"
import { Option, Schema } from "effect"
import { dirname, join } from "node:path"

const root = join(import.meta.dir, "..")

export const wrangler = ["node", join(root, "node_modules/wrangler/wrangler-dist/cli.js")] as const

export interface Settings {
  readonly url: string
  readonly variables: { readonly HAND_PUBLIC_KEYS: string; readonly REN_URL: string }
}

// oxlint-disable-next-line ren/no-comments -- The errors name the setting and never its value: somebody can put the signing keys there by mistake.
export const settings = (env: Readonly<Record<string, string | undefined>>): Settings => {
  const [url, renUrl] = ["DEVICE_RELAY_URL", "REN_URL"].map((name) => {
    const value = env[name]?.replace(/\/$/u, "") ?? ""
    if (!URL.canParse(value)) throw new Error(`${name} is not a URL`)
    return value
  })
  const keys = Schema.decodeUnknownOption(Signature.PublicKeys)(env.HAND_PUBLIC_KEYS)
  if (Option.isNone(keys))
    throw new Error("HAND_PUBLIC_KEYS is not the output of packages/schema/script/public-keys.ts")
  return {
    url: url ?? "",
    variables: { HAND_PUBLIC_KEYS: Schema.encodeSync(Signature.PublicKeys)(keys.value), REN_URL: renUrl ?? "" },
  }
}

export interface Built {
  readonly config: string
  readonly version: string
}

export const build = async (out: string, variables: Settings["variables"]): Promise<Built> => {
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
  Schema.Struct({ versions: Schema.Tuple([Schema.Struct({ version_id: Schema.String })]) }),
)

const Version = Schema.fromJsonString(Schema.Struct({ annotations: Schema.Struct({ "workers/tag": Schema.String }) }))

const liveVersion = async (command: ReadonlyArray<string>, config: string) => {
  const ask = (...input: ReadonlyArray<string>) =>
    Bun.$`${command} ${input} --json --config ${config}`.cwd(dirname(config)).quiet().nothrow().text()
  const live = Schema.decodeUnknownOption(Live)(await ask("deployments", "status"))
  if (Option.isNone(live)) return Option.none()
  return Option.map(
    Schema.decodeUnknownOption(Version)(await ask("versions", "view", live.value.versions[0].version_id)),
    (version) => version.annotations["workers/tag"],
  )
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
