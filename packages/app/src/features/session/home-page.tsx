import { Preference } from "../../lib/preference.js"
import { PromptInput } from "./prompt-input.js"
import { Logomark } from "../../icons/logomark.js"
import { ModelPicker } from "../../components/model-picker.js"
import { AgentPicker } from "./agent-picker.js"
import { WorkingIn } from "../../components/working-in.js"
import { RepositoriesPicker } from "./repositories-picker.js"
import { useState } from "react"
import { Composer, Selection } from "@ren/chat"
import { ChatReact } from "@ren/chat/react"
import { useMutation } from "@tanstack/react-query"
import { getRouteApi, useNavigate, useRouter } from "@tanstack/react-router"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { toast } from "@ren/ui/sonner"
import { useMe } from "../../lib/use-me.js"
import { useModels } from "../../lib/use-models.js"
import { useSelection } from "../../lib/use-selection.js"
import { useSpaces } from "../../lib/use-spaces.js"
import { errorMessage } from "../../lib/errors.js"
import { startChat } from "../../lib/chat.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { Drafts } from "../../lib/drafts.js"
import { Artifacts } from "../../lib/artifacts.js"
import { useMentionSuggestions } from "./use-composer-suggestions.js"
import { ComposerMotion } from "../../lib/composer-motion.js"
import { RouterContext } from "../../lib/router-context.js"

const route = getRouteApi("/_authed/_shell/")

export function HomePage(props: {
  draftKey: string
  initialDraft: Composer.Draft
  artifact?: Artifacts.Mention | undefined
  onStarted?: (() => void) | undefined
}) {
  const { api, platform } = RouterContext.useRouterContext()
  const me = useMe()
  const navigate = useNavigate()
  const router = useRouter()
  const spaces = useSpaces().joined
  const search = route.useSearch()
  const remembered = Preference.usePreference(ChatPreferences.homeSpace)
  const setPreference = Preference.useSetPreference()
  const kept = Drafts.useDraft(props.draftKey, props.initialDraft)
  const draft = kept.draft
  const setDraft = kept.set
  const spaceId =
    draft.chat?.spaceId ?? spaces.find((space) => space.id === (search.spaceId ?? remembered))?.id ?? spaces.at(0)?.id
  const [sessionId, setSessionId] = useState(() => draft.chat?.sessionId ?? Session.ID.create())
  const [picking, setPicking] = useState(false)
  const history = Drafts.useHistory()
  const models = useModels(sessionId, spaceId)
  const selections = ChatReact.useAtoms().selections
  const selection = useSelection({
    scope: props.draftKey,
    spaceId,
    models: models.models,
    fallback: models.fallback,
  })
  const [sent, setSent] = useState<{
    readonly draft: Composer.Draft
    readonly agent: string
    readonly model: typeof selection.model
  }>()
  const shown = sent ?? { draft, agent: selection.agent, model: selection.model }
  const prepare = useMutation(api.chat.prepare.mutationOptions())
  const [prepared, setPrepared] = useState<ReadonlySet<string>>(() => new Set())
  const create = useMutation(api.session.create.mutationOptions())
  const createInBackground = useMutation(api.session.create.mutationOptions())
  const mentions = useMentionSuggestions(spaceId, draft)
  const suggest = mentions.suggest
  const starting = create.isPending
  const loading = models.loading || selection.waiting
  const chooseSpace = (next: string) => {
    setPreference(ChatPreferences.homeSpace, next)
    void navigate({ to: "/", search: { spaceId: next } })
  }
  const type = (next: Composer.Draft) => {
    setDraft(next)
    if (spaceId && !Composer.isBlank(next) && !prepared.has(spaceId)) {
      setPrepared(new Set([...prepared, spaceId]))
      prepare.mutate({ id: spaceId })
      void router.loadRouteChunk(router.routesById["/_authed/_shell/sessions/$sessionId/"])
    }
  }
  const waiting = starting || loading
  const open = (id: Session.ID) => void navigate({ to: "/sessions/$sessionId", params: { sessionId: id } })
  const send = (options: { readonly alternative: boolean }) => {
    const trimmed = Composer.message(draft).trim()
    if (!trimmed || !spaceId || waiting) return
    const files = Composer.files(draft)
    const message = {
      id: Composer.messageID(draft) ?? SessionMessage.ID.create(),
      text: Artifacts.resolveMention(mentions.resolve(trimmed).text, props.artifact),
      ...(files.length > 0 && { files: files.map((file) => ({ path: file.path, name: file.name })) }),
    }
    history.prepend(draft)
    const picked = selection.read()
    const start = selection.switches({ reverted: false })
    const created = (options.alternative ? createInBackground : create).mutateAsync({
      id: sessionId,
      spaceId,
      ...(start.agent?.id && { agentId: start.agent.id }),
      message,
      ...(start.model && { model: start.model }),
    })
    selections.update(sessionId, selection.promote)
    selection.replace(Selection.empty)
    const restore = () => {
      selections.update(sessionId, () => Selection.empty)
      selection.replace(picked)
    }
    startChat(platform, me.user.id, sessionId, {
      spaceId,
      created,
      message: { id: message.id, text: message.text, ...(files.length > 0 && { files }) },
    })
    void created.then(props.onStarted, () => undefined)
    setDraft(Composer.empty)
    if (options.alternative) {
      setSessionId(Session.ID.create())
      void created.then(
        () =>
          toast.success("Chat started in the background", {
            action: { label: "Open chat", onClick: () => open(sessionId) },
          }),
        (error: unknown) => {
          history.remove(draft)
          restore()
          kept.update((current) => (Composer.isBlank(current) ? draft : current))
          toast.error("Could not start the chat", { description: errorMessage(error) })
        },
      )
      return
    }
    setSent(shown)
    ComposerMotion.leave()
    open(sessionId)
    created.catch((error: unknown) => {
      history.remove(draft)
      restore()
      setSent(undefined)
      const next = Session.ID.create()
      setSessionId(next)
      setDraft(draft.chat ? Composer.withChat(draft, { spaceId: draft.chat.spaceId, sessionId: next }) : draft)
      toast.error("Could not start the chat", { description: errorMessage(error) })
      if (router.state.location.pathname.endsWith(sessionId)) void navigate({ to: "/", search })
    })
  }
  return (
    <div className="relative flex flex-1 flex-col items-center justify-center px-6 pt-4">
      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
        <Logomark
          outline
          className="h-[min(40vh,--spacing(84))] w-auto shrink-0 -translate-y-1/4 mask-b-from-25% mask-b-to-72% text-foreground/10"
        />
      </div>
      <div className="relative flex w-full max-w-3xl flex-col gap-2">
        <div className="relative flex flex-col gap-2">
          <PromptInput
            placement="home"
            header={
              <>
                <WorkingIn
                  spaces={spaces}
                  spaceId={spaceId}
                  disabled={starting || Boolean(draft.chat)}
                  onChange={chooseSpace}
                />
                <RepositoriesPicker spaceId={spaceId} disabled={starting || Boolean(draft.chat)} />
              </>
            }
            spaceId={spaceId}
            value={shown.draft}
            onChange={type}
            onSubmit={send}
            alternative="Start the chat in the background"
            onChooseModel={() => setPicking(true)}
            sending={starting}
            files={{
              sessionId,
              spaceId,
              update: (change) =>
                kept.update((current) => {
                  const next = change(current)
                  return Composer.files(next).length > 0 && spaceId && !next.chat
                    ? Composer.withChat(next, { sessionId, spaceId })
                    : next
                }),
            }}
            suggest={suggest}
            artifact={props.artifact}
            model={
              <>
                <AgentPicker
                  agents={loading ? [] : selection.agents}
                  value={shown.agent}
                  disabled={starting}
                  onChange={selection.chooseAgent}
                  onCycle={selection.cycleAgent}
                />
                <ModelPicker
                  models={models.models}
                  value={shown.model}
                  loading={loading}
                  disabled={starting}
                  onChange={selection.chooseModel}
                  effortOf={selection.effortOf}
                  open={picking}
                  onOpenChange={setPicking}
                />
              </>
            }
          />
        </div>
      </div>
    </div>
  )
}
