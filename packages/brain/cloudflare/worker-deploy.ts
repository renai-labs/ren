export * as WorkerDeploy from "./worker-deploy.js"

const tries = 5
const againAfterMs = 10_000

// oxlint-disable-next-line ren/no-comments -- Cloudflare measures the start of the worker at each upload. The same worker can pass at the next try. 10021 is its code for a worker that it refused to start.
const isStartRefused = (output: string) => /startup exceeded CPU time limit|\[code: 10021\]/iu.test(output)

// oxlint-disable-next-line ren/no-comments -- The settings go with the deploy. `wrangler secret put` makes a deployment of its own, which ignores the 24 hours of wrangler.jsonc and stops running turns after 5 minutes.
export const args = (input: { readonly config: string; readonly settings: string; readonly isImmediate: boolean }) => [
  "deploy",
  "--config",
  input.config,
  "--secrets-file",
  input.settings,
  ...(input.isImmediate ? ["--durable-objects-code-update-mode", "immediate"] : []),
]

export const deploy = async (input: {
  readonly command: ReadonlyArray<string>
  readonly wait: (ms: number) => Promise<unknown>
}) => {
  const attempt = async (left: number): Promise<number> => {
    const child = Bun.spawn([...input.command], {
      env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    })
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    process.stdout.write(stdout)
    process.stderr.write(stderr)
    if (code === 0 || left === 1 || !isStartRefused(stdout + stderr)) return code
    process.stdout.write(`Cloudflare refused the start of the worker; ${left - 1} more tries\n`)
    await input.wait(againAfterMs)
    return attempt(left - 1)
  }
  return attempt(tries)
}
