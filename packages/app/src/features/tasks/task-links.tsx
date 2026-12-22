import { ActionForm, InputField } from "../../components/action-form.js"
import type { PullRequestInfo, TaskInfo, TaskLinkInfo as LinkInfo } from "@ren/client"
import { TaskActions } from "./task-actions.js"
import { TaskLink } from "@ren/schema/task-link"
import { IconPlus, IconWorld, IconX } from "@tabler/icons-react"
import { Task } from "@ren/schema/task"
import { Button, IconButton } from "@ren/ui/button"
import { PopoverPanel } from "@ren/ui/popover"
import { GitHubMark, LinearMark, SlackMark } from "../../icons/brands.js"
import { PullRequestIcon, pullRequestStateLabel } from "../../components/pull-request-icon.js"
import { Link } from "@ren/ui/link"
import { TaskLayout } from "../../components/task-layout.js"
import { cn } from "cn"
import type { ReactNode } from "react"

export function PropertySection(props: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col">
      <h2 className={TaskLayout.sectionTitle}>{props.title}</h2>
      {props.children}
    </section>
  )
}

const kinds = {
  github_pr: { mark: GitHubMark, name: "GitHub pull request", add: "Link pull request" },
  github_issue: { mark: GitHubMark, name: "GitHub issue", add: "Link issue" },
  linear_issue: { mark: LinearMark, name: "Linear issue", add: "Link issue" },
  slack_thread: { mark: SlackMark, name: "Slack thread", add: "Link thread" },
  url: { mark: IconWorld, name: "Link", add: "Add link" },
}

function LinkMark(props: { link: LinkInfo; pull?: PullRequestInfo | undefined }) {
  const Icon = URL.canParse(props.link.url) ? kinds[props.link.kind].mark : IconWorld
  return (
    <span className="flex shrink-0">
      {props.link.kind === "github_pr" ? (
        <PullRequestIcon state={props.pull?.state} className="size-3.5" />
      ) : (
        <Icon className="size-3.5 text-foreground" />
      )}
    </span>
  )
}

export function LinkChip(props: { link: LinkInfo }) {
  return (
    <span
      title={props.link.url}
      className="flex h-5 max-w-28 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium tabular-nums ring-1 ring-border"
    >
      <LinkMark link={props.link} />
      <span className="truncate">{TaskLink.shortLabel(props.link)}</span>
    </span>
  )
}

function AddLink(props: { links: ReadonlyArray<LinkInfo>; onAdd: (url: string) => void }) {
  const { overlay, input, text: url, setError, reset } = TaskActions.usePrompt()
  const parsed = URL.parse(url)
  const link = parsed && ["http:", "https:"].includes(parsed.protocol) ? TaskLink.classify(url) : undefined
  const kind = link?.kind ?? "url"
  const info = kinds[kind]
  const label = TaskLink.label({ url, kind })
  const onOpenChange = (next: boolean) => {
    overlay.onOpenChange(next)
    setError(undefined)
  }
  const submit = () => {
    if (!url) return setError("Paste a link.")
    if (!link) return setError("Use a link that starts with https://.")
    if (props.links.some((existing) => TaskLink.classify(existing.url).key === link.key))
      return setError("This task already has this link.")
    if (props.links.length >= Task.maximumLinks) return setError(`A task has at most ${Task.maximumLinks} links.`)
    props.onAdd(url)
    reset()
  }
  return (
    <PopoverPanel
      root={{ open: overlay.open, onOpenChange }}
      trigger={
        <Button variant="ghost" className={cn(TaskLayout.property, "text-muted-foreground")}>
          <IconPlus />
          Add link
        </Button>
      }
      align="start"
      className="w-96 p-3"
    >
      <ActionForm className="flex flex-col gap-3" noValidate onSubmit={submit}>
        <InputField
          label="Link"
          {...input}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder="Paste a pull request, issue, Slack thread or any link"
        >
          {!input.error && link ? (
            <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
              <info.mark className="size-3.5 shrink-0 text-foreground" />
              <span className="truncate">{label === info.name ? info.name : `${info.name} · ${label}`}</span>
            </p>
          ) : null}
        </InputField>
        <Button type="submit" size="sm" className="self-end">
          {info.add}
        </Button>
      </ActionForm>
    </PopoverPanel>
  )
}

type Edit = { onAdd: (url: string) => void; onRemove: (link: LinkInfo) => void }

function LinkRow({ link, pull, edit }: { link: LinkInfo; pull: PullRequestInfo | undefined; edit: Edit | undefined }) {
  const label = pull?.title ?? TaskLink.label(link)
  return (
    <div className="group/link -ms-(--ui-gutter) flex h-(--ui-property-height) max-w-full min-w-0 items-center gap-2 rounded-(--ui-r) ps-(--ui-gutter) pr-1 ui-text-small hover:bg-muted">
      <LinkMark link={link} pull={pull} />
      <Link href={link.url} external appearance="plain" title={link.url} className="min-w-0 flex-1 truncate text-sm">
        {label}
        {pull?.state ? <span className="sr-only">, {pullRequestStateLabel(pull.state)}</span> : null}
      </Link>
      {edit ? (
        <IconButton
          icon={IconX}
          aria-label={`Remove ${label}`}
          className="shrink-0 rounded-full text-muted-foreground opacity-0 transition-opacity duration-150 group-hover/link:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100"
          onClick={() => edit.onRemove(link)}
        />
      ) : null}
    </div>
  )
}

const order = Object.keys(kinds)

export function TaskLinkSections(props: {
  links: TaskInfo["links"]
  pullRequests: ReadonlyArray<PullRequestInfo> | undefined
  edit: Edit | undefined
}) {
  const edit = props.edit
  const pulls = new Map(props.pullRequests?.map((pull) => [pull.url, pull]))
  if (props.links.length === 0 && !edit) return null
  return (
    <PropertySection title="Links">
      {props.links
        .toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))
        .map((link) => (
          <LinkRow key={link.id} link={link} pull={pulls.get(link.url)} edit={edit} />
        ))}
      {edit ? <AddLink links={props.links} onAdd={edit.onAdd} /> : null}
    </PropertySection>
  )
}
