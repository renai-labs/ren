import { useId } from "react"
import type { FactoryInfo, SpaceInfo } from "@ren/client"
import { Factory } from "@ren/schema/factory"
import { FactoryCheck } from "@ren/schema/factory-check"
import { Infra } from "@ren/schema/infra"
import { useNavigate } from "@tanstack/react-router"
import { Composer } from "@ren/chat"
import { IconAlertTriangle, IconPencil } from "@tabler/icons-react"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { Textarea } from "@ren/ui/textarea"
import { stringify } from "yaml"
import { actionButton, textInput } from "../../components/action-form.js"
import { useTextDraft } from "../../components/editable-text.js"
import { FactoryFlow } from "./factory-flow.js"
import { PageActions, PageTabs, ViewTabs, SectionLoading } from "../../components/page.js"
import { FactorySample } from "../../components/route-skeleton.js"
import { Drafts } from "../../lib/drafts.js"
import { Spec } from "../../lib/spec.js"
import { useSpaceUpdate } from "../../lib/use-spaces.js"
import { type FactoryAgents, useFactoryAgents, useSpace } from "./use-space.js"
import { SpaceFrame } from "./space-frame.js"
import { Keyboard } from "../../platform/keyboard.js"

type FactoryView = "flow" | "spec"

type ViewProps = { view: FactoryView; onView: (view: FactoryView) => void }

const decode = Spec.decoder(Infra.FactoryDeclaration)

function translate<Ref extends object>(
  factory: FactoryInfo | Infra.FactoryDeclaration,
  lookup: ReadonlyMap<string, string>,
  reference: (value: string) => Ref,
) {
  const resolve = (key: string) => lookup.get(key) ?? key
  const agent = (item: { agentId: string } | { agent: string }) =>
    reference(resolve("agentId" in item ? item.agentId : item.agent))
  return {
    maxHandoffs: factory.maxHandoffs ?? Factory.defaultMaxHandoffs,
    agents: factory.agents.map((entry) => ({
      ...agent(entry),
      ...(entry.maxRuns && { maxRuns: entry.maxRuns }),
      ...(entry.finish && { finish: true as const }),
      ...(entry.to && {
        to: entry.to.map((edge) => ({
          ...agent(edge),
          ...(edge.max && { max: edge.max }),
          ...(edge.else && { else: resolve(edge.else) }),
          ...(edge.start && { start: edge.start }),
        })),
      }),
    })),
  }
}

const readSpec = (text: string, agents: Pick<ReadonlySet<string>, "has">) => {
  const decoded = Spec.read(text, decode)
  if (decoded._tag === "invalid") return { problems: decoded.problems.map(Spec.label) }
  const entries = decoded.declaration.agents
  const problems = [
    ...entries.flatMap((entry, index) =>
      agents.has(entry.agent) ? [] : [`agents.${index}.agent: ${entry.agent} is not an agent in this space.`],
    ),
    ...FactoryCheck.issues(entries, "agent").map(({ path, issue }) =>
      Spec.label({ path: path.join("."), message: issue }),
    ),
  ]
  return problems.length ? { problems } : { declaration: decoded.declaration }
}

function SpecEditor(props: {
  text: string
  change: ((value: string) => void) | undefined
  problems: readonly string[] | undefined
  save: () => void
}) {
  const problemsId = useId()
  return (
    <>
      <div className="flex min-h-0 flex-1 scrollbar-thin overflow-auto overscroll-contain">
        <div
          aria-hidden
          className="shrink-0 py-3 ps-4 pe-3 text-end font-mono text-sm/6 text-muted-foreground tabular-nums select-none"
        >
          {props.text.split("\n").map((_, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a line number is its position
            <div key={index}>{index + 1}</div>
          ))}
        </div>
        <Textarea
          {...textInput("Factory spec", props.text, (value) => props.change?.(value))}
          aria-invalid={props.problems && true}
          aria-describedby={props.problems && problemsId}
          readOnly={!props.change}
          spellCheck={false}
          wrap="off"
          onKeyDown={Keyboard.submit(props.save)}
          className="min-h-full flex-1 resize-none self-start overflow-hidden rounded-none border-0 bg-transparent py-3 ps-0 pe-4 font-mono text-sm/6 aria-invalid:ring-0 md:text-sm/6 dark:bg-transparent"
        />
      </div>
      {props.problems ? (
        <ul id={problemsId} className="flex flex-col gap-1 border-t px-4 py-3 text-xs text-destructive">
          {props.problems.map((problem) => (
            <li key={problem} className="flex items-start gap-1.5">
              <IconAlertTriangle className="mt-px size-3.5 shrink-0" />
              {problem}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

function FactoryCard({ space, agents, view, onView }: ViewProps & { space: SpaceInfo; agents: FactoryAgents }) {
  const update = useSpaceUpdate(space.id)
  const saved = stringify(translate(space.factory, agents.names, (agent) => ({ agent })))
  const draft = useTextDraft(saved)
  const { declaration, problems } = readSpec(draft.text, agents.ids)
  const flow = view === "flow"
  const shown = flow && problems && draft.changed ? readSpec(saved, agents.ids).declaration : declaration
  const canSave = space.canUpdate && draft.changed && !update.pending && declaration !== undefined
  const save = () => {
    if (!canSave) return
    update.save(
      { factory: translate(declaration, agents.ids, (agentId) => ({ agentId })) },
      { onSaved: draft.onSaved, failure: "Couldn’t save the factory" },
    )
  }
  const change = space.canUpdate ? draft.change : undefined
  const tools = () => {
    const unsaved = draft.changed || update.pending || problems
    if (flow) {
      if (problems && !update.pending)
        return (
          <span className="text-xs text-muted-foreground">Showing the saved factory. Fix spec.yaml to update it.</span>
        )
      return unsaved ? <Badge variant="secondary">Unsaved</Badge> : null
    }
    if (!change) return null
    return (
      <div className="flex items-center gap-1">
        {unsaved ? actionButton("Discard", draft.discard, { size: "sm", disabled: update.pending }) : null}
        <Button size="sm" disabled={!canSave} onClick={save}>
          {update.pending ? "Saving…" : "Save"}
        </Button>
      </div>
    )
  }
  return (
    <>
      <PageTabs>
        <ViewTabs value={view} onChange={onView} items={{ flow: "Flow", spec: "spec.yaml" }} />
      </PageTabs>
      <SpaceFrame.Tools>{tools()}</SpaceFrame.Tools>
      <div
        data-slot="factory-canvas"
        data-view={view}
        className="flex min-h-120 flex-1 flex-col contain-size data-[view=spec]:bg-(--ui-panel)"
      >
        {flow ? (
          <FactoryFlow
            key={draft.text}
            factory={shown ?? { agents: [], maxHandoffs: Factory.defaultMaxHandoffs }}
            descriptions={agents.descriptions}
          />
        ) : (
          <SpecEditor text={draft.text} change={change} problems={problems} save={save} />
        )}
      </div>
    </>
  )
}

export function SpaceFactory(props: ViewProps) {
  const space = useSpace()
  const agents = useFactoryAgents(space.id)
  const navigate = useNavigate()
  const write = Drafts.useWrite()
  const edit = () => {
    write(Drafts.space(space.id), Composer.withText(Composer.empty, `Edit the factory of the ${space.name} space: `))
    void navigate({ to: "/", search: { spaceId: space.id } })
  }
  return (
    <>
      {space.canUpdate ? (
        <PageActions>{actionButton("Edit with Ren", edit, { icon: IconPencil, variant: "outline" })}</PageActions>
      ) : null}
      <SectionLoading resource="factory" loading={agents.isPending} className="flex flex-1 flex-col">
        {agents.data ? <FactoryCard {...props} space={space} agents={agents.data} /> : <FactorySample />}
      </SectionLoading>
    </>
  )
}
