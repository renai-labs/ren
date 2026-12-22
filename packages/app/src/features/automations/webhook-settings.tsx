import { useState, type ReactNode } from "react"
import type { WebhookInfo, WebhookSecret, WebhookSignature, WebhookTested } from "@ren/client"
import { Array, Struct } from "effect"
import { IconCode, IconPlus, IconX } from "@tabler/icons-react"
import { toast } from "@ren/ui/sonner"
import { IconButton } from "@ren/ui/button"
import { Dialog, DialogFooter, DialogPanel } from "@ren/ui/dialog"
import { FieldError } from "@ren/ui/field"
import { Input } from "@ren/ui/input"
import { Textarea } from "@ren/ui/textarea"
import { formatDate } from "@ren/ui/time"
import { actionButton, ActionButton, InputField, textInput } from "../../components/action-form.js"
import { Cancel } from "../../components/form-dialog-content.js"
import { OptionSelect } from "../../components/option-select.js"
import { Row, Rows, Section } from "../../components/page.js"
import { errorMessage, reportFailure } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { Webhooks } from "../../lib/webhooks.js"
import { WebhookCode } from "./run-history.js"

type Props = {
  webhook: WebhookInfo
  parser: Webhooks.ParserDraft
  onChange: (patch: Partial<Webhooks.ParserDraft>) => void
}

const row = (title: string, control: ReactNode, description?: string) => (
  <Row key={title} title={title} description={description}>
    {control}
  </Row>
)

const action = (label: string, onClick: () => void, options: Parameters<typeof actionButton>[2]) =>
  actionButton(label, onClick, { variant: "outline", ...options })

const summaryOf = (items: ReadonlyArray<WebhookTested>) => {
  const broken = Array.countBy(items, (item) => item.broken)
  const passed = Array.countBy(items, (item) => item.outcome === "passed")
  const ignored = Array.countBy(items, (item) => item.outcome === "ignored" && !item.broken)
  return `${ignored} ignored · ${passed} would start a session · ${broken} broken`
}

export function WebhookSettings(props: Props) {
  const preset = props.webhook.preset
  const test = RouterContext.useAction((api) => api.webhook.test)
  const input = { id: props.webhook.id, ...(!preset && { parser: Webhooks.parserOf(props.parser) }) }
  return (
    <>
      {preset ? (
        <Section
          title="Setup"
          description={`Updated by ${preset.appName} on ${formatDate(preset.updatedAt)}. The app keeps the message and the parser.`}
        >
          <p className="text-sm whitespace-pre-wrap">{preset.setup ?? "The app no longer has this preset."}</p>
        </Section>
      ) : null}
      <Signature {...props} />
      <Section title="Parser" description="Which requests start a session, and which continue one.">
        {preset ? (
          <WebhookCode>{JSON.stringify(props.webhook.parser, null, 2)}</WebhookCode>
        ) : (
          <ParserFields {...props} />
        )}
        <div className="flex flex-wrap items-center gap-3">
          <ActionButton variant="outline" pending={test.isPending} onClick={() => test.mutate(input)}>
            Test on the last 20 requests
          </ActionButton>
          {test.data ? <span className="text-sm text-muted-foreground">{summaryOf(test.data.items)}</span> : null}
          {test.error ? <FieldError>{errorMessage(test.error)}</FieldError> : null}
        </div>
      </Section>
    </>
  )
}

const encodings = [
  { value: "hex", label: "Hex" },
  { value: "base64", label: "Base64" },
] as const

type TextRow = readonly [title: string, placeholder: string, description?: string]

const textRow = (
  [title, placeholder, description]: TextRow,
  value: string,
  change: (value: string) => void,
  className = "w-56 font-mono",
) =>
  row(
    title,
    <Input {...textInput(title, value, change)} placeholder={placeholder} className={className} />,
    description,
  )

const headerRow: TextRow = ["Header", "x-hub-signature-256", "The request header that carries the secret or signature."]
const prefixRow: TextRow = ["Prefix", "sha256=", "Text before the signature in the header."]

function Signature(props: Props) {
  const signature = props.parser.signature
  const set = (next: WebhookSignature) => props.onChange({ signature: next })
  const preset = props.webhook.preset
  const editable = !preset && "header" in signature ? signature : undefined
  const check = (kind: WebhookSignature["kind"]) => {
    const header = editable?.header ?? Webhooks.authHeader
    if (kind === "hmac") return set({ kind, header, encoding: "hex" })
    if (kind === "header") return set({ kind, header })
    set({ kind })
  }
  const fields = () => {
    if (!editable) return null
    const header = textRow(headerRow, editable.header, (value) => set({ ...editable, header: value.toLowerCase() }))
    if (editable.kind === "header") return header
    const { kind, encoding } = editable
    const updatePrefix = (prefix: string) => set({ kind, header: editable.header, encoding, ...(prefix && { prefix }) })
    const encode = (value: typeof encoding) => set({ ...editable, encoding: value })
    return [
      header,
      row(
        "Encoding",
        <OptionSelect
          aria-label="Encoding"
          items={encodings}
          value={encoding}
          onValueChange={encode}
          className="w-56"
        />,
      ),
      textRow(prefixRow, editable.prefix ?? "", updatePrefix),
    ]
  }
  const kinds = Webhooks.signatureKinds
  return (
    <Rows title="Signature" description="How Ren checks that a request comes from the other app.">
      {row(
        "Check",
        preset ? (
          <span className="text-sm text-muted-foreground">{Webhooks.signatureLabels[signature.kind]}</span>
        ) : (
          <OptionSelect
            aria-label="Check"
            items={kinds}
            value={signature.kind}
            onValueChange={check}
            className="w-56"
          />
        ),
      )}
      {fields()}
      <SigningSecret webhook={props.webhook} />
    </Rows>
  )
}

function SigningSecret({ webhook: { id, hasSigningSecret } }: { webhook: WebhookInfo }) {
  const reveal = RouterContext.useAction((api) => api.webhook.revealSigningSecret)
  const set = RouterContext.useAction((api) => api.webhook.setSigningSecret)
  const [shown, setShown] = useState<string>()
  const [replacing, setReplacing] = useState(false)
  const [pasted, setPasted] = useState("")
  const show = () =>
    reveal.mutate(
      { id },
      {
        onError: reportFailure("Couldn’t show the secret"),
        onSuccess: (saved: WebhookSecret) => setShown(saved.secret),
      },
    )
  const replace = (secret?: string) =>
    set.mutate(
      { id, ...(secret && { secret }) },
      {
        onError: reportFailure("Couldn’t set the signing secret"),
        onSuccess: (generated: WebhookSecret) => {
          setReplacing(false)
          setPasted("")
          setShown(secret ? undefined : generated.secret)
          toast.success(secret ? "Signing secret saved" : "Signing secret made. Copy it into the other app.")
        },
      },
    )
  const secret = pasted.trim()
  const status = hasSigningSecret ? "Set" : "Not set"
  return (
    <Row
      title="Signing secret"
      description={shown ? <code className="font-mono break-all text-foreground select-all">{shown}</code> : status}
    >
      {hasSigningSecret ? action("Reveal", show, { size: "sm", disabled: reveal.isPending }) : null}
      {action(hasSigningSecret ? "Replace" : "Set secret", () => setReplacing(true), { size: "sm" })}
      <Dialog open={replacing} onOpenChange={setReplacing}>
        <DialogPanel
          title="Set the signing secret"
          description="Paste the secret that the other app shows, or let Ren make one to paste there."
        >
          <InputField
            label="Secret"
            id="webhook-secret"
            placeholder="whsec_…"
            value={pasted}
            onValueChange={setPasted}
            autoComplete="off"
          />
          <DialogFooter>
            <Cancel />
            {action("Make one", () => replace(), { disabled: set.isPending })}
            {actionButton("Save secret", () => replace(secret), {
              variant: "default",
              disabled: set.isPending || !secret,
            })}
          </DialogFooter>
        </DialogPanel>
      </Dialog>
    </Row>
  )
}

function ParserFields(props: Props) {
  const filter = props.parser.filter
  const set = props.onChange
  const cel = typeof filter === "string"
  const edit = (key: keyof typeof Webhooks.paths | "filter") => (value: string) => set({ [key]: value })
  const rows = cel ? Webhooks.conditionsOf(filter) : filter
  const toggle = () => rows && set({ filter: cel ? rows : Webhooks.celOf(rows) })
  const conditionRow = (condition: Webhooks.Condition, index: number, list: readonly Webhooks.Condition[]) => {
    const change = (patch: Partial<Webhooks.Condition>) => set({ filter: list.with(index, { ...condition, ...patch }) })
    const number = index + 1
    const input = (key: "path" | "value", label: string) =>
      textInput(`${label} ${number}`, condition[key], (value) => change({ [key]: value }))
    return (
      <div key={condition.id} className="grid grid-cols-[1fr_9rem_1fr_auto] gap-2">
        <Input {...input("path", "Path")} placeholder="body.event.event" />
        <OptionSelect
          aria-label={`Operator ${number}`}
          items={Webhooks.operators}
          value={condition.operator}
          onValueChange={(operator) => change({ operator })}
          className="w-full"
        />
        <Input
          {...input("value", "Value")}
          disabled={condition.operator === "exists"}
          placeholder={condition.operator === "is one of" ? "opened, ready_for_review" : "user signed up"}
        />
        <IconButton
          icon={IconX}
          size="icon"
          aria-label={`Remove condition ${number}`}
          onClick={() => set({ filter: list.toSpliced(index, 1) })}
        />
      </div>
    )
  }
  return (
    <>
      <div className="flex flex-col gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex min-h-8 items-center justify-between gap-4">
          <span className="text-sm font-medium">Start a session when</span>
          {actionButton(cel ? "Edit as rows" : "Edit as CEL", toggle, { size: "sm", disabled: !rows, icon: IconCode })}
        </div>
        {cel ? (
          <Textarea
            {...textInput("Start a session when, as CEL", filter, edit("filter"))}
            className="min-h-16 font-mono text-sm"
            placeholder="has(body.event)"
          />
        ) : (
          <div className="flex flex-col gap-2">
            {filter.length === 0 ? (
              <p className="text-xs text-muted-foreground">Every request starts or continues a session.</p>
            ) : null}
            {filter.map(conditionRow)}
            {action("Add condition", () => set(Webhooks.withCondition(props.parser)), {
              size: "sm",
              className: "self-start",
              icon: IconPlus,
            })}
          </div>
        )}
      </div>
      <Rows>
        {Struct.keys(Webhooks.paths).map((key) =>
          textRow(Webhooks.paths[key], props.parser[key], edit(key), "w-72 font-mono"),
        )}
      </Rows>
    </>
  )
}
