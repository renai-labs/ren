import { OpenForm } from "./form-dialog-content.js"
import { Activity, useState } from "react"
import { IconInfoCircle, IconLock, IconPencil, IconPlus, IconTrash } from "@tabler/icons-react"
import type { Permission } from "@ren/schema/permission"
import { Result, String } from "effect"
import { Alert, AlertDescription } from "@ren/ui/alert"
import { Field, FieldDescription, FieldError, FieldGroup, FieldLegend, FieldSet, FieldSummary } from "@ren/ui/field"
import { actionButton, ActionButton, InputField, TextField, useFieldError } from "./action-form.js"
import { plural } from "../lib/format.js"
import { RadioGroup, RadioGroupItem } from "@ren/ui/radio-group"
import { Textarea } from "@ren/ui/textarea"
import { ToggleGroup, ToggleGroupItem } from "@ren/ui/toggle-group"
import { Permissions } from "../lib/permissions.js"
import { PageActions, PageTabs, ViewTabs, Row, Rows } from "./page.js"
import { ResourceTable, RowLabel } from "./resource-table.js"
import { RowMenu } from "./row-menu.js"
import { Choice, useSettingsDraft } from "./settings-shared.js"
import { StatusBadge } from "./status-badge.js"

type Rules = Permission.RuleList

interface InheritedRules {
  readonly source: string
  readonly rules: Rules
}

type EditorProps = {
  rules: Rules
  inherited?: ReadonlyArray<InheritedRules> | undefined
  scopeName: string
  readOnly: boolean
  saving: boolean
  onSave: (rules: Rules) => Promise<unknown>
}

type Layered = EditorProps & { all: Array<Permission.Rule & { source: string | undefined; index: number }> }

const effects = {
  ask: { label: "Ask first", tone: "warn", help: "Someone in the chat approves it. In automations it is refused." },
  deny: { label: "Never", tone: "error", help: "Agents can’t do it." },
} as const

const views = { simple: "Simple", rules: "Rules", json: "JSON" }

function DecisionRow(props: Layered & { action: (typeof Permissions.common)[number] }) {
  const { value: action, label, description, pattern } = props.action
  const defaults = Permissions.defaults(props.all, action)
  const lock = Permissions.strictest(defaults.filter((rule) => rule.source !== undefined))
  const value = Permissions.strictest(defaults)?.effect ?? "allow"
  const patterns = props.all.filter((rule) => rule.action === action && rule.resource !== "*")
  const asks = patterns.filter((rule) => rule.effect === "ask").length
  const denies = patterns.length - asks
  const summary = [asks && `Asks for ${plural(asks, "pattern")}`, denies && `Denies ${plural(denies, "pattern")}`]
    .filter(Boolean)
    .join(", ")
  const choose = ([selected]: string[]) => {
    const next = Permissions.decisions.find((choice) => choice === selected)
    if (next && next !== value)
      void props.onSave(Permissions.withDefault(props.rules, action, next)).catch(() => undefined)
  }
  return (
    <Row
      title={label}
      badge={
        lock ? (
          <span className="flex items-center gap-1 text-xs font-normal text-muted-foreground">
            <IconLock className="size-3.5" />
            Set by {lock.source}
          </span>
        ) : undefined
      }
      description={summary ? `${description} ${summary}.` : description}
    >
      <ToggleGroup variant="outline" size="sm" spacing={0} aria-label={label} value={[value]} onValueChange={choose}>
        {Permissions.decisions.map((choice) => {
          if (!pattern && choice === "ask") return null
          const locked = lock && Permissions.isStricter(lock.effect, choice)
          return (
            <ToggleGroupItem
              key={choice}
              value={choice}
              disabled={props.readOnly || props.saving || locked}
              className="px-3 text-muted-foreground aria-pressed:text-foreground"
            >
              {locked ? <IconLock data-icon="inline-start" /> : null}
              {String.capitalize(choice)}
            </ToggleGroupItem>
          )
        })}
      </ToggleGroup>
    </Row>
  )
}

const removal = {
  title: "Remove this rule?",
  description: "Agents stop following it. Rules set elsewhere still apply.",
  action: "Remove rule",
}

function RulesTable(props: Layered & { onEdit: (index: number) => void }) {
  const keys = new Map<string, number>()
  const rows = props.all.map(({ source, action, resource, effect, index }) => {
    const key = JSON.stringify([source, action, resource])
    const occurrence = keys.get(key) ?? 0
    keys.set(key, occurrence + 1)
    const known = Permissions.byAction.get(action)
    return { source, action, resource, effect, index, id: `${key}:${occurrence}`, known, label: known?.label ?? action }
  })
  return (
    <ResourceTable
      fixed
      rows={rows}
      selection={{
        label: "rules",
        name: (rule) => `${rule.label} ${rule.resource}`,
        copy: { "Copy patterns": (rule) => rule.resource },
        remove: {
          action: "Remove",
          allowed: (rule) => !props.readOnly && rule.source === undefined,
          description: "Agents stop following the selected rules. Rules set elsewhere still apply.",
          run: (selected) => {
            const indexes = new Set(selected.map((rule) => rule.index))
            return props.onSave(props.rules.filter((_, index) => !indexes.has(index)))
          },
        },
      }}
      tr={({ source }) => ({ className: source === undefined ? undefined : "text-muted-foreground" })}
      empty="No rules. Agents act on their own."
      columns={{
        Action: ({ label, known, action }) => <RowLabel code={known && action}>{label}</RowLabel>,
        Pattern: {
          width: "w-2/5",
          title: (rule) => rule.resource,
          cell: ({ resource, known }) => {
            if (resource !== "*") return <span className="truncate font-mono text-xs">{resource}</span>
            const noun = known?.pattern?.noun
            return <span className="text-muted-foreground">{noun ? `Every ${noun}` : "Everything"}</span>
          },
        },
        Effect: {
          width: "w-28",
          cell: ({ effect }) => <StatusBadge tone={effects[effect].tone}>{effects[effect].label}</StatusBadge>,
        },
        "Set by": Boolean(props.inherited?.length) && {
          width: "w-32",
          className: "truncate",
          cell: ({ source }) =>
            source === undefined ? (
              props.scopeName
            ) : (
              <span className="flex items-center gap-1">
                <IconLock className="size-3.5 shrink-0" />
                {source}
              </span>
            ),
        },
        "": {
          width: "w-15",
          cell: ({ source, index, label }) => {
            if (source !== undefined || props.readOnly) return null
            const remove = () => props.onSave(props.rules.toSpliced(index, 1))
            return (
              <RowMenu
                label={`${label} rule actions`}
                items={[
                  { label: "Edit", icon: IconPencil, onSelect: () => props.onEdit(index) },
                  { label: "Remove", icon: IconTrash, onSelect: remove, confirm: removal },
                ]}
              />
            )
          },
        },
      }}
    />
  )
}

function JsonRules(props: EditorProps & { active: boolean }) {
  const [draft, setDraft] = useState<{ text: string; error?: string }>()
  const invalid = draft?.error ? true : undefined
  const reset = () => setDraft(undefined)
  const save = () => {
    if (!draft) return
    const parsed = Permissions.parse(draft.text)
    if (Result.isFailure(parsed)) return setDraft({ text: draft.text, error: parsed.failure.message })
    void props.onSave(parsed.success).then(reset, () => undefined)
  }
  return (
    <>
      {props.readOnly || !props.active ? null : (
        <PageActions>
          {actionButton("Cancel", reset, { variant: "outline", disabled: !draft || props.saving })}
          <ActionButton pending={props.saving} disabled={!draft} onClick={save}>
            Save rules
          </ActionButton>
        </PageActions>
      )}
      <Field data-invalid={invalid}>
        <Textarea
          aria-label="Rules as JSON"
          aria-invalid={invalid}
          spellCheck={false}
          readOnly={props.readOnly}
          disabled={props.saving}
          className="min-h-60 rounded-xl bg-card p-4 font-mono text-xs md:text-xs dark:bg-card"
          value={draft?.text ?? JSON.stringify(props.rules, null, 2)}
          onChange={(event) => setDraft({ text: event.currentTarget.value })}
        />
        <FieldError className="whitespace-pre-wrap">{draft?.error}</FieldError>
      </Field>
    </>
  )
}

const tool = {
  label: "Tool name",
  placeholder: "linear_save_issue",
  help: "An app’s tool or any other tool. * matches any text.",
}

function RuleDialog(props: Layered & { index: number; onClose: () => void }) {
  const { index, rules, saving } = props
  const validation = useFieldError()
  const { draft, change, id, input } = useSettingsDraft(
    "permission-rule",
    () => Permissions.draftOf(rules.at(index)),
    validation,
  )
  const { rule, known, pattern, validate } = Permissions.editor(draft)
  const covered =
    rule.action &&
    rule.resource &&
    props.all.find((outer) => outer.source !== undefined && Permissions.covers(outer, rule))
  const effectChoices = Permissions.effects.map((value) => {
    const disabled = value === "ask" && !pattern
    return (
      <Field key={value} orientation="horizontal" data-disabled={disabled || undefined}>
        <RadioGroupItem value={value} id={id(value)} disabled={disabled} />
        <FieldSummary htmlFor={id(value)} label={effects[value].label} description={effects[value].help} />
      </Field>
    )
  })
  const field = (name: "tool" | "pattern", { label, placeholder, help }: typeof tool) => (
    <InputField {...input(name)} {...{ name, label, placeholder, help }} className="font-mono" disabled={saving} />
  )
  return (
    <OpenForm
      onClose={props.onClose}
      title={rules[index] ? "Edit rule" : "Add rule"}
      description="Make agents ask first, or never do something."
      submit={rules[index] ? "Save rule" : "Add rule"}
      pending={saving}
      cancel="outline"
      noValidate
      onSubmit={(element) => {
        const found = validate(rules, index, props.scopeName)
        if (found) return validation.reject(element, id(found.field), found.message)
        validation.clear()
        void props.onSave(rules.toSpliced(index, 1, rule)).catch(() => undefined)
      }}
    >
      <FieldGroup>
        <TextField id={id("action")} label="Action" error={validation.error(id("action"))} help={known?.description}>
          {(control) => (
            <Choice
              {...control}
              label="Action"
              value={draft.choice}
              options={Permissions.choices}
              className="w-full"
              disabled={saving}
              onChange={change("choice")}
            />
          )}
        </TextField>
        {known ? null : field("tool", tool)}
        {pattern ? (
          field("pattern", pattern)
        ) : (
          <FieldDescription>This rule applies to every use of the tool.</FieldDescription>
        )}
        <FieldSet>
          <FieldLegend variant="label">Effect</FieldLegend>
          <RadioGroup value={rule.effect} onValueChange={change("effect")} disabled={saving}>
            {effectChoices}
          </RadioGroup>
        </FieldSet>
        {covered ? (
          <Alert>
            <IconInfoCircle />
            <AlertDescription>
              {covered.source} already {covered.effect === "deny" ? "denies" : "asks first for"} this, so the rule
              changes nothing.
            </AlertDescription>
          </Alert>
        ) : null}
      </FieldGroup>
    </OpenForm>
  )
}

export function PermissionRules(props: EditorProps) {
  const all = [...(props.inherited ?? []), { source: undefined, rules: props.rules }].flatMap((layer) =>
    layer.rules.map((rule, index) => ({ ...rule, index, source: layer.source })),
  )
  const [view, setView] = useState<keyof typeof views>("simple")
  const [editing, setEditing] = useState<number | "add">()
  const index = editing === "add" ? props.rules.length : editing
  const close = () => setEditing(undefined)
  const save = async (rules: Rules) => {
    await props.onSave(rules)
    close()
    setView("rules")
  }
  return (
    <>
      <PageTabs>
        <ViewTabs label="Show permissions as" value={view} onChange={setView} items={views} />
      </PageTabs>
      {!props.readOnly && view !== "json" ? (
        <PageActions>
          {actionButton("Add rule", () => setEditing("add"), { icon: IconPlus, variant: "default" })}
        </PageActions>
      ) : null}
      <Activity mode={view === "simple" ? "visible" : "hidden"}>
        <Rows>
          {Permissions.common.map((action) => (
            <DecisionRow key={action.value} {...props} action={action} all={all} />
          ))}
        </Rows>
      </Activity>
      <Activity mode={view === "rules" ? "visible" : "hidden"}>
        <RulesTable {...props} all={all} onEdit={setEditing} />
      </Activity>
      <Activity mode={view === "json" ? "visible" : "hidden"}>
        <JsonRules {...props} active={view === "json"} />
      </Activity>
      {index !== undefined ? <RuleDialog {...props} all={all} index={index} onSave={save} onClose={close} /> : null}
    </>
  )
}

export function PermissionRulesSample() {
  return <PermissionRules rules={[]} scopeName="" readOnly saving={false} onSave={() => Promise.resolve()} />
}
