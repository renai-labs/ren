import { IconArrowLeft, IconCheck, IconCopy } from "@tabler/icons-react"
import { useId, useState, type ReactNode } from "react"
import { GithubIcon } from "../ui/github-icon.js"
import { ChevronRightIcon } from "../ui/icons.js"
import type { Addition, TemplateDetail } from "./template-types.js"

const sections = [
  { title: "Agents it adds", kinds: ["Agent", "Subagent", "Factory"] },
  { title: "Apps it can use", kinds: ["App", "Uses"] },
  { title: "Jobs that run on their own", kinds: ["Schedule", "Webhook"] },
  { title: "Apps it connects to", kinds: ["GitHub", "Slack"] },
  { title: "What it already knows", kinds: ["Memory"] },
]

const connections = new Set(["GitHub", "Slack"])

function useCopy() {
  const [copied, setCopied] = useState(false)
  return {
    copied,
    copy: (text: string) =>
      void navigator.clipboard
        .writeText(text)
        .then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1500)
        })
        .catch(() => undefined),
  }
}

function CopyLink(props: { template: TemplateDetail }) {
  const link = useCopy()
  return (
    <button
      type="button"
      className="l-btn-soft l-btn"
      onClick={() => link.copy(`${window.location.origin}/templates/${encodeURIComponent(props.template.slug)}/`)}
    >
      {link.copied ? <IconCheck className="size-4" aria-hidden /> : null}
      {link.copied ? "Copied" : "Copy link"}
    </button>
  )
}

function Prompt(props: { text: string }) {
  const prompt = useCopy()
  return (
    <li className="flex items-center gap-3 rounded-xl bg-l-surface py-3 pr-3 pl-5">
      <p className="min-w-0 flex-1 l-lead whitespace-pre-wrap text-l-fg">{props.text}</p>
      <button
        type="button"
        aria-label={prompt.copied ? "Copied" : "Copy the prompt"}
        onClick={() => prompt.copy(props.text)}
        className="grid size-8 shrink-0 place-items-center rounded-md text-l-muted transition-colors-quick hover:bg-l-soft hover:text-l-fg focus-visible:outline-2 focus-visible:outline-l-muted"
      >
        {prompt.copied ? <IconCheck className="size-4" aria-hidden /> : <IconCopy className="size-4" aria-hidden />}
      </button>
    </li>
  )
}

const isGlyph = (icon: string) => /lucide-static|\/skill-icons\/|@tabler\/icons|\/heroicons@/u.test(icon)

function AppTile(props: { name: string; icon: string | undefined }) {
  const [failed, setFailed] = useState(false)
  if (props.icon && !failed && isGlyph(props.icon))
    return (
      <span className="grid size-9 place-items-center rounded-lg bg-l-soft" aria-hidden>
        <img src={props.icon} alt="" onError={() => setFailed(true)} className="size-5 brightness-0 invert" />
      </span>
    )
  if (props.icon && !failed)
    return (
      <img
        src={props.icon}
        alt=""
        onError={() => setFailed(true)}
        className="size-9 rounded-lg bg-l-soft object-cover"
      />
    )
  return (
    <span className="grid size-9 place-items-center rounded-lg bg-l-soft l-body text-l-muted" aria-hidden>
      {props.name.at(0)}
    </span>
  )
}

function AdditionName(props: { item: Addition }) {
  if (props.item.kind === "GitHub")
    return (
      <span className="inline-flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-lg bg-l-fg text-l-bg [&>svg]:size-6" aria-hidden>
          <GithubIcon />
        </span>
        GitHub
      </span>
    )
  if (connections.has(props.item.kind)) return props.item.kind
  if (props.item.kind === "Uses" || props.item.kind === "App")
    return (
      <span className="inline-flex items-center gap-3">
        <AppTile name={props.item.name} icon={props.item.icon} />
        {props.item.name}
      </span>
    )
  return (
    <span className={props.item.kind === "Factory" || props.item.kind === "Memory" ? "font-l-mono" : undefined}>
      {props.item.name}
    </span>
  )
}

function Section(props: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="grid gap-5 lg:grid-cols-[300px_minmax(0,1fr)] lg:gap-10">
      <h2 id={id} className="l-title-sm text-l-fg">
        {props.title}
      </h2>
      <div className="min-w-0">{props.children}</div>
    </section>
  )
}

export function TemplateDetailContent(props: { template: TemplateDetail }) {
  const template = props.template
  return (
    <div className="mx-auto flex max-w-[960px] flex-col gap-20">
      <div
        className={`grid gap-10 lg:items-center lg:gap-14 ${template.listing.image ? "lg:grid-cols-[minmax(0,1fr)_380px]" : ""}`}
      >
        <div>
          <a
            href="/templates/"
            className="-ml-3 inline-flex h-8 items-center gap-1.5 rounded-full px-3 l-small text-l-muted transition-colors-quick hover:bg-l-soft hover:text-l-fg focus-visible:outline-2 focus-visible:outline-l-muted"
          >
            <IconArrowLeft className="size-4" aria-hidden />
            Templates
          </a>
          <h1 className="mt-5 l-display-sm text-l-fg sm:l-display-lg">{template.name}</h1>
          <p className="mt-5 max-w-[560px] l-lead text-pretty whitespace-pre-line text-l-muted">
            {template.listing.body || template.description}
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <a href={`/add-template/${encodeURIComponent(template.slug)}`} className="l-btn l-btn-solid">
              Add to Ren
              <ChevronRightIcon />
            </a>
            <CopyLink template={template} />
          </div>
        </div>
        {template.listing.image ? (
          <img src={template.listing.image} alt="" className="aspect-[4/3] w-full rounded-3xl object-cover" />
        ) : null}
      </div>

      <div className="flex flex-col gap-16">
        {sections.map((section) => {
          const items = template.additions.filter((item) => section.kinds.includes(item.kind))
          if (!items.length) return null
          return (
            <Section key={section.title} title={section.title}>
              <ul className="flex flex-col gap-8">
                {items.map((item) => (
                  <li key={`${item.kind}:${item.name}`}>
                    <p className="l-lead text-l-fg">
                      <AdditionName item={item} />
                    </p>
                    {item.detail && !connections.has(item.kind) ? (
                      <p className="mt-1.5 l-body text-pretty text-l-muted">
                        {item.kind === "Subagent" ? `Subagent. ${item.detail}` : item.detail}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Section>
          )
        })}
        {template.listing.examplePrompts.length ? (
          <Section title="Try asking">
            <ul className="flex flex-col gap-3">
              {template.listing.examplePrompts.map((prompt) => (
                <Prompt key={prompt} text={prompt} />
              ))}
            </ul>
          </Section>
        ) : null}
      </div>
    </div>
  )
}
