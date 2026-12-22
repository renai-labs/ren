import { Preference } from "../../lib/preference.js"
import { PromptInput } from "./prompt-input.js"
import { HomeFrame } from "../../components/chat-skeleton.js"
import { ModelSelect } from "../../components/model-picker.js"
import { WorkingIn } from "../../components/working-in.js"
import { RepositoriesPicker } from "./repositories-picker.js"
import { useRef, useState } from "react"
import { Composer } from "@ren/chat"
import { getRouteApi, useRouter } from "@tanstack/react-router"
import { Session } from "@ren/schema/session"
import { SessionMessage } from "@ren/schema/session/message"
import { toast } from "@ren/ui/sonner"
import { useSpaces } from "../../lib/use-spaces.js"
import { errorMessage } from "../../lib/errors.js"
import { startChat } from "../../lib/chat.js"
import { ChatPreferences } from "../../lib/chat-preferences.js"
import { Drafts } from "../../lib/drafts.js"
import { Artifacts } from "../../lib/artifacts.js"
import { useMentionSuggestions } from "./use-mention-sources.js"
import { ComposerMotion } from "../../lib/composer-motion.js"
import { RouterContext } from "../../lib/router-context.js"
import { chatLink } from "../../lib/navigation.js"
import { useComposerModels, withUploadChat } from "./chat-view.js"

const route = getRouteApi("/_authed/_shell/")

export function HomePage(props: {
  draftKey: string
  initialDraft: Composer.Draft
  onStarted?: (() => void) | undefined
  artifact?: Artifacts.Mention | undefined
}) {
  const { api, platform } = RouterContext.useRouterContext()
  const router = useRouter()
  const spaces = useSpaces().joined
  const search = route.useSearch()
  const [remembered, remember] = Preference.useSetting(ChatPreferences.homeSpace)
  const kept = Drafts.useStore(props.draftKey, props.initialDraft)
  const draft = Drafts.useValue(kept, (value) => value)
  const spaceId =
    draft.chat?.spaceId ?? spaces.find((space) => space.id === (search.spaceId ?? remembered))?.id ?? spaces.at(0)?.id
  const [sessionId, setSessionId] = useState(() => draft.chat?.sessionId ?? Session.ID.create())
  const [sent, setSent] = useState<Composer.Draft>()
  const history = Drafts.useHistory()
  const writeDraft = Drafts.useWrite()
  const models = useComposerModels(spaceId)
  const value = sent ?? draft
  const picker = models.picker(kept, value)
  const model = picker.value
  const write = RouterContext.useWrite()
  const prepared = useRef(new Set<string>())
  const create = RouterContext.useAction((api) => api.session.create)
  const mentions = useMentionSuggestions(spaceId, draft)
  const starting = create.isPending
  const scope = { spaceId, disabled: starting || Boolean(draft.chat) }
  const chooseSpace = (next: string) => {
    remember(next)
    void router.navigate({ to: "/", search: { spaceId: next } })
  }
  const type = (next: Composer.Draft) => {
    kept.set(model && !next.model && !Composer.isBlank(next) ? Composer.withModel(next, model) : next)
    if (spaceId && !Composer.isBlank(next) && !prepared.current.has(spaceId)) {
      prepared.current.add(spaceId)
      void write(api.chat.prepare, { id: spaceId }).catch(() => undefined)
      void router.loadRouteChunk(router.routesById["/_authed/_shell/sessions/$sessionId/"])
    }
  }
  const waiting = starting || picker.loading
  const open = () => void router.navigate(chatLink(sessionId))
  const send = async ({ alternative }: { alternative: boolean }) => {
    const trimmed = Composer.message(draft).trim()
    if (!trimmed || !spaceId || waiting || !(await models.allow(model)) || kept.get() !== draft) return
    const files = Composer.files(draft)
    const id = Composer.messageID(draft) ?? SessionMessage.ID.create()
    const text = Artifacts.resolveMention(mentions.resolve(trimmed).text, props.artifact)
    const message = <T,>(items: readonly T[]) => ({ id, text, ...(items.length > 0 && { files: items }) })
    history.prepend(draft)
    const input = {
      id: sessionId,
      spaceId,
      message: message(files.map(({ path, name }) => ({ path, name }))),
      ...(model && { model }),
    }
    const created = alternative ? write(api.session.create, input) : create.mutateAsync(input)
    void created.then(props.onStarted, () => undefined)
    startChat(platform, history.userId, sessionId, { spaceId, created, message: message(files) })
    kept.set(Composer.empty)
    if (draft.model && model) writeDraft(Drafts.session(sessionId), Composer.withModel(Composer.empty, model))
    if (alternative) setSessionId(Session.ID.create())
    else {
      setSent(draft)
      ComposerMotion.leave()
      open()
    }
    void created.then(
      () => {
        if (alternative)
          toast.success("Chat started in the background", { action: { label: "Open chat", onClick: open } })
      },
      (error: unknown) => {
        history.remove(draft)
        toast.error("Could not start the chat", { description: errorMessage(error) })
        if (alternative) return kept.update((current) => (Composer.isBlank(current) ? draft : current))
        setSent(undefined)
        const next = Session.ID.create()
        setSessionId(next)
        kept.set(draft.chat ? Composer.withChat(draft, { spaceId: draft.chat.spaceId, sessionId: next }) : draft)
        if (router.state.location.pathname.endsWith(sessionId)) void router.navigate({ to: "/", search })
      },
    )
  }
  return (
    <HomeFrame>
      <PromptInput
        placement="home"
        header={
          <>
            <WorkingIn {...scope} spaces={spaces} onChange={chooseSpace} />
            <RepositoriesPicker {...scope} />
          </>
        }
        spaceId={spaceId}
        value={value}
        onChange={type}
        onSubmit={(options) => void send(options)}
        alternative="Start the chat in the background"
        onChooseModel={models.choose}
        sending={starting}
        files={{
          sessionId,
          spaceId,
          update: (change) => kept.update((current) => withUploadChat(change(current), sessionId, spaceId)),
        }}
        suggest={mentions.suggest}
        artifact={props.artifact}
        model={<ModelSelect {...picker} disabled={starting} />}
      />
    </HomeFrame>
  )
}
