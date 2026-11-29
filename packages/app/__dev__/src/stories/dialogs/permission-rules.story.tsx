import type { Permission } from "@ren/schema/permission"
import { useState } from "react"
import { Page } from "../../../../src/components/page.js"
import {
  PermissionRules,
  PermissionRulesSample,
  type InheritedRules,
} from "../../../../src/components/permission-rules.js"
import type { Play } from "../../kit/play.js"
import { shape, text } from "../../kit/samples.js"
import { control, story, type Ctx } from "../../kit/story.js"

type Rule = Permission.Rule

const ownSamples: ReadonlyArray<Rule> = [
  { action: "shell", resource: "git push *", effect: "ask" },
  { action: "edit", resource: "*.env", effect: "deny" },
  { action: "webfetch", resource: "https://internal.example.com/*", effect: "ask" },
  { action: "linear_save_issue", resource: "*", effect: "ask" },
  { action: "read", resource: "secrets/*", effect: "deny" },
  { action: "shell", resource: "rm -rf *", effect: "deny" },
] as Rule[]

const organization: ReadonlyArray<Rule> = [
  { action: "shell", resource: "*", effect: "ask" },
  { action: "edit", resource: "/etc/*", effect: "deny" },
  { action: "websearch", resource: "*salaries*", effect: "deny" },
] as Rule[]

const space: ReadonlyArray<Rule> = [{ action: "webfetch", resource: "*", effect: "deny" }] as Rule[]

const scopes = {
  organization: {
    title: "Permissions",
    description: "What agents in every space may do, and what they ask first.",
    scopeName: "Your organization",
    inherited: undefined,
  },
  space: {
    title: "Permissions",
    description: "What agents in this space may do, on top of your organization’s rules.",
    scopeName: "This space",
    inherited: [{ source: "Organization", rules: organization }],
  },
  agent: {
    title: "Permissions",
    description: "Rules for this agent, on top of your organization’s and the space’s where a chat runs.",
    scopeName: "This agent",
    inherited: [
      { source: "Organization", rules: organization },
      { source: "Space", rules: space },
    ],
  },
} as const

function rulesOf(ctx: Ctx): Rule[] {
  const pattern = ctx.text("pattern")
  return Array.from({ length: ctx.number("rules") }, (_unused, index) => {
    const sample = ownSamples[index % ownSamples.length]!
    const round = Math.floor(index / ownSamples.length)
    const resource =
      index === 0 && pattern ? pattern : round === 0 ? sample.resource : `${sample.resource.replace("*", "")}${round}/*`
    return { ...sample, resource }
  })
}

function Rules(props: { ctx: Ctx }) {
  const ctx = props.ctx
  const scope = scopes[ctx.get<keyof typeof scopes>("scope")]
  const [rules, setRules] = useState<ReadonlyArray<Rule>>(() => rulesOf(ctx))
  const [saving, setSaving] = useState(false)
  const outcome = ctx.get("outcome")
  return (
    <Page title={scope.title} description={scope.description}>
      {ctx.is("part", "sample") ? (
        <PermissionRulesSample />
      ) : (
        <PermissionRules
          rules={rules}
          inherited={scope.inherited as ReadonlyArray<InheritedRules> | undefined}
          scopeName={scope.scopeName}
          readOnly={ctx.is("account", "reader")}
          saving={saving}
          onSave={(next) => {
            setSaving(true)
            if (outcome === "saving") return new Promise(() => undefined)
            return new Promise((resolve, reject) =>
              setTimeout(() => {
                setSaving(false)
                if (outcome === "failed") reject(new Error("The settings changed since you opened them."))
                else resolve(setRules(next))
              }, 400),
            )
          }}
        />
      )}
    </Page>
  )
}

async function tab(play: Play, label: string) {
  await play.click(await play.find(`text=${label}`))
}

async function addRule(play: Play) {
  const add = [...document.querySelectorAll<HTMLElement>("button")].find(
    (button) => (button.textContent ?? "").trim() === "Add rule" && !button.closest("[role=dialog]"),
  )
  if (!add) throw new Error("play: no Add rule button")
  await play.click(add)
  await play.find("[role=dialog]")
}

export default story({
  title: "Permission rules",
  section: "Settings",
  description:
    "What agents may do in a scope (PermissionRules): the organization's Permissions page, a space's Permissions tab and an agent's page. A Simple view (allow / ask / deny per common action, locked where an outer scope is stricter), a Rules table with the rules set above, a JSON editor, and the Add / Edit rule dialog. The caller loads the rules and saves them; PermissionRulesSample is the placeholder its loading skeleton draws.",
  source: ["packages/app/src/components/permission-rules.tsx"],
  dropped:
    "Data: the rules arrive loaded from the caller (its loading state is PermissionRulesSample, under Part). A failed save keeps the view as it was; the error toast is the caller's.",
  width: 1100,
  height: 900,
  controls: {
    part: control.select(
      "Part",
      [
        { value: "rules", label: "PermissionRules" },
        { value: "sample", label: "PermissionRulesSample (loading placeholder)" },
      ],
      "rules",
    ),
    scope: control.select(
      "Scope",
      [
        { value: "organization", label: "Organization (no rules above)" },
        { value: "space", label: "A space (organization rules above)" },
        { value: "agent", label: "An agent (organization and space above)" },
      ],
      "space",
    ),
    account: control.account([
      { value: "admin", label: "May change the rules" },
      { value: "reader", label: "Read only (no Add rule, no menus)" },
    ]),
    state: control.state([
      { value: "simple", label: "Simple view" },
      { value: "rules", label: "Rules table" },
      { value: "menu", label: "Rules table: a rule's menu open" },
      { value: "remove", label: "Rules table: Remove confirmation" },
      { value: "json", label: "JSON view" },
      { value: "jsonEdited", label: "JSON edited (Save rules enabled)" },
      { value: "jsonInvalid", label: "JSON invalid (error under the editor)" },
      { value: "add", label: "Add rule dialog" },
      { value: "addOther", label: "Add rule: Other tool…" },
      { value: "addMissing", label: "Add rule with no pattern (field error)" },
      { value: "addDuplicate", label: "Add rule that already exists (field error)" },
      { value: "addCovered", label: "Add rule an outer scope already covers (note)" },
      { value: "actionMenu", label: "Add rule: Action menu open" },
      { value: "edit", label: "Edit rule dialog" },
      { value: "decide", label: "Simple: switched Read files to Ask" },
    ]),
    outcome: control.select(
      "Saving",
      [
        { value: "saved", label: "Saves" },
        { value: "saving", label: "Still saving (controls disabled)" },
        { value: "failed", label: "Fails" },
      ],
      "saved",
      { group: "State" },
    ),
    rules: control.quantity("Own rules", 6, [0, 1, 6, 60]),
    pattern: control.text("First rule's pattern", "", { help: "Empty: git push *." }),
  },
  presets: [
    { label: "Agent, rules table", values: { scope: "agent", state: "rules" } },
    { label: "No rules, table", values: { rules: 0, state: "rules" } },
    { label: "Read only, rules", values: { account: "reader", state: "rules" } },
    {
      label: "Long pattern",
      values: { state: "rules", pattern: text.url },
      note: "The pattern truncates in its column; the full value is in its title.",
    },
    { label: "Unbreakable pattern", values: { state: "rules", pattern: text.unbreakable } },
    { label: "Right-to-left pattern", values: { state: "rules", pattern: shape.rtl } },
    { label: "Narrow", values: { state: "rules", scope: "agent" }, width: 640 },
  ],
  render: (ctx) => <Rules ctx={ctx} />,
  play: async (ctx, play) => {
    const state = ctx.get("state")
    if (ctx.is("part", "sample") || state === "simple") return
    await play.find("[role=tab]", 6000)
    if (state === "decide") {
      const group = await play.find('[aria-label="Read files"]')
      const ask = [...group.querySelectorAll<HTMLElement>("button")].find(
        (button) => (button.textContent ?? "").trim() === "Ask",
      )
      if (ask) await play.click(ask)
      return
    }
    if (state === "rules" || state === "menu" || state === "remove") {
      await tab(play, "Rules")
      if (state === "rules") return
      if (ctx.is("account", "reader") || ctx.number("rules") === 0) return
      await play.click(await play.find('[aria-label$=" rule actions"]'))
      if (state === "menu") return
      await play.click(await play.find("text=Remove"))
      return
    }
    if (state.startsWith("json")) {
      await tab(play, "JSON")
      if (state === "json" || ctx.is("account", "reader")) return
      const editor = await play.find('textarea[aria-label="Rules as JSON"]')
      await play.type(
        state === "jsonInvalid"
          ? '[{ "action": "shell", "resource": "git push *" '
          : '[\n  { "action": "shell", "resource": "git push --force *", "effect": "deny" }\n]',
        editor,
      )
      if (state === "jsonInvalid") await play.click(await play.find("text=Save rules"))
      return
    }
    if (ctx.is("account", "reader")) return
    if (state === "edit") {
      await tab(play, "Rules")
      if (ctx.number("rules") === 0) return
      await play.click(await play.find('[aria-label$=" rule actions"]'))
      await play.click(await play.find("text=Edit"))
      return
    }
    await addRule(play)
    if (state === "add") return
    if (state === "actionMenu") return play.click('[role=dialog] [aria-label="Action"]')
    if (state === "addOther") {
      await play.click('[role=dialog] [aria-label="Action"]')
      await play.wait(200)
      await play.click("text=Other tool…")
      return play.type("linear_save_issue", await play.find("#permission-rule-tool"))
    }
    const pattern = await play.find("#permission-rule-pattern")
    if (state === "addDuplicate") await play.type("git push *", pattern)
    if (state === "addCovered") await play.type("npm publish", pattern)
    if (state === "addCovered") return
    const submit = [...document.querySelectorAll<HTMLElement>("[role=dialog] button[type=submit]")].at(0)
    if (submit) await play.click(submit)
  },
})
