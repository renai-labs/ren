import type { ReferenceInfo } from "@ren/client"
import { useState } from "react"
import { AddRepositoriesDialog } from "../../../../src/components/add-repositories-dialog.js"
import { fail, offline, pending } from "../../kit/mock/fetch.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

const catalog = [
  { name: "ren", description: "The Ren monorepo: app, server, brain and executor." },
  { name: "iron-proxy", description: "The egress proxy every hand's traffic goes through." },
  { name: "docs", description: "Public documentation site." },
  { name: "billing-service", description: "Invoices, plans and usage metering." },
  { name: "mobile", description: "The iOS and Android app." },
  { name: "infra", description: "Terraform for staging and production." },
  { name: "design-tokens", description: "Colours, type and spacing for every client." },
  { name: "webhook-relay", description: "Retries and signs outgoing webhooks." },
] as const

const names = {
  recorded: undefined,
  long: [text.identifier, text.unbreakable, "retry-webhook-deliveries-that-fail-with-a-5xx-and-show-them"],
  scripts: [shape.rtl, shape.cjk, shape.emoji, shape.diacritics],
} as const

const existingRefs: ReadonlyArray<ReferenceInfo> = [
  {
    alias: "ren",
    repository: "https://github.com/renai-labs/ren",
    description: "The Ren monorepo: app, server, brain and executor.",
  } as ReferenceInfo,
]

function listing(ctx: Ctx) {
  const replaced = names[ctx.get<keyof typeof names>("names")]
  const repositories = Array.from({ length: ctx.number("repositories") }, (_unused, index) => {
    const base = catalog[index % catalog.length]!
    const round = Math.floor(index / catalog.length)
    const slug = `${base.name}${round ? `-${round + 1}` : ""}`
    const name = replaced ? `${replaced[index % replaced.length]}${index >= replaced.length ? ` ${index}` : ""}` : slug
    return {
      kind: "github" as const,
      url: `https://github.com/renai-labs/${slug}`,
      name: replaced ? name : `renai-labs/${slug}`,
      description: base.description,
    }
  })
  return [{ kind: "github" as const, installed: ctx.is("github", "connected"), repositories }]
}

function Dialog(props: { outcome: "saved" | "saving" | "failed"; existing: ReadonlyArray<ReferenceInfo> }) {
  const [open, setOpen] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<Error | null>(null)
  if (!open) return null
  return (
    <AddRepositoriesDialog
      existing={props.existing}
      saving={saving}
      error={error}
      onAdd={() => {
        setSaving(true)
        setError(null)
        if (props.outcome === "saving") return new Promise(() => undefined)
        return new Promise<void>((resolve, reject) =>
          setTimeout(() => {
            setSaving(false)
            if (props.outcome === "failed") {
              const failure = new Error("Could not read renai-labs/docs from GitHub: the GitHub App cannot read it.")
              setError(failure)
              reject(failure)
            } else {
              setOpen(false)
              resolve()
            }
          }, 400),
        )
      }}
      onClose={() => setOpen(false)}
    />
  )
}

export default story({
  title: "Add repositories dialog",
  section: "Dialogs and sheets",
  description:
    "The dialog that adds GitHub repositories to a space, from the space's Repositories tab and the composer's repositories picker: a searchable list of the repositories the organization's GitHub App can read (GET /repositories), with check boxes, or a pasted URL; the caller saves the picked ones and passes its saving and error state.",
  source: ["packages/app/src/components/add-repositories-dialog.tsx"],
  dropped:
    "Account: the dialog checks no role (callers decide who may add). The toast after adding is the caller's. Other git hosts: GET /repositories only lists GitHub.",
  overlay: true,
  width: 960,
  height: 720,
  controls: {
    github: control.feature(
      "GitHub",
      [
        { value: "connected", label: "GitHub App installed" },
        { value: "missing", label: "Not connected (Connect GitHub)" },
      ],
      "connected",
    ),
    data: control.data([
      { value: "loaded", label: "Loaded" },
      { value: "loading", label: "Loading (Loading…)" },
      { value: "failed", label: "Failed to list (message in the list)" },
      { value: "offline", label: "Offline" },
      { value: "allAdded", label: "Every repository already in the space" },
    ]),
    state: control.state([
      { value: "open", label: "Just opened" },
      { value: "search", label: "Search with results (“web”)" },
      { value: "noMatch", label: "Search that matches nothing" },
      { value: "pickedOne", label: "One picked (Add repository)" },
      { value: "pickedMany", label: "Three picked (Add 3 repositories)" },
      { value: "paste", label: "Pasted a GitHub URL (Add …)" },
      { value: "pasteBranch", label: "Pasted a /tree/<branch> URL (branch shown)" },
      { value: "pasteKnown", label: "Pasted a repository already in the space (disabled)" },
      { value: "pasteOther", label: "Pasted a GitLab URL (disabled)" },
      { value: "pastedPicked", label: "Pasted URL added to the picks" },
      { value: "saving", label: "Adding: still saving" },
      { value: "failed", label: "Adding failed (error under the list)" },
    ]),
    repositories: control.quantity("Repositories GitHub can read", 8, [0, 1, 8, 60]),
    names: control.select(
      "Repository names",
      [
        { value: "recorded", label: "Typical (renai-labs/…)" },
        { value: "long", label: "Long and unbreakable" },
        { value: "scripts", label: "Right-to-left, CJK, emoji" },
      ],
      "recorded",
      { group: "Content" },
    ),
  },
  presets: [
    { label: "Not connected, empty search", values: { github: "missing", repositories: 0 } },
    { label: "Long names, picked", values: { names: "long", state: "pickedMany" } },
    { label: "60 repositories", values: { repositories: 60 } },
    { label: "Phone width", values: { state: "pickedMany" }, width: 390 },
  ],
  api: (ctx) => ({
    "GET /repositories": ctx.is("data", "loading")
      ? pending
      : ctx.is("data", "failed")
        ? () => fail("UnavailableError", "GitHub did not answer within 10s.")
        : ctx.is("data", "offline")
          ? offline
          : () => listing(ctx),
  }),
  render: (ctx) => {
    const all = ctx.is("data", "allAdded")
      ? listing(ctx)[0]!.repositories.map(
          (repository) =>
            ({ alias: repository.name, repository: repository.url, description: repository.name }) as ReferenceInfo,
        )
      : existingRefs
    return (
      <Dialog
        existing={all}
        outcome={ctx.is("state", "saving") ? "saving" : ctx.is("state", "failed") ? "failed" : "saved"}
      />
    )
  },
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (state === "open") return
    const input = await play.find("[data-slot=command-input]")
    const typed: Record<string, string> = {
      search: "web",
      noMatch: "zzzz-nothing",
      paste: "https://github.com/vercel/next.js",
      pasteBranch: "https://github.com/vercel/next.js/tree/canary",
      pasteKnown: "https://github.com/renai-labs/ren",
      pasteOther: "https://gitlab.com/gitlab-org/gitlab",
      pastedPicked: "https://github.com/vercel/next.js",
    }
    const value = typed[state]
    if (value) {
      await play.type(value, input)
      if (state !== "pastedPicked") return
      await play.click(await play.find("[cmdk-item]"))
      return
    }
    if (!ctx.is("data", "loaded")) return
    await play.find("[cmdk-item]")
    const items = [...document.querySelectorAll<HTMLElement>("[cmdk-item]")]
    for (const item of items.slice(0, state === "pickedOne" ? 1 : 3)) await play.click(item)
    if (state === "pickedOne" || state === "pickedMany") return
    const add = [...document.querySelectorAll<HTMLElement>("[data-slot=dialog-footer] button")].at(-1)
    if (!add) throw new Error("play: no Add button")
    await play.click(add)
    if (state === "failed") await play.wait(600)
  },
})
