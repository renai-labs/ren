import { Seed } from "@ren/client/react"
import { linkOptions } from "@tanstack/react-router"
import type { WebhookRequestOutcome } from "@ren/client"
import { Struct } from "effect"
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueries,
  useInfiniteQuery,
  type InfiniteData,
} from "@tanstack/react-query"
import { toast } from "@ren/ui/sonner"
import { Automations, type Automation, type Draft, type Source } from "./automations.js"
import { useCopy } from "./use-copy.js"
import { reportFailure } from "./errors.js"
import { Pages } from "./pages.js"
import { RouterContext } from "./router-context.js"
import type { Runtime } from "./runtime.js"
import { localTimeZone, refreshEvery } from "./schedules.js"
import { Webhooks } from "./webhooks.js"

const triggerLists = (client: Runtime.Context["client"], spaceId: string) => ({
  schedule: Pages.all(["schedule", "all", spaceId], client.schedule.list, { spaceId }),
  webhook: Pages.all(["webhook", "all", spaceId], client.webhook.list, { spaceId }),
})

const listOf = (data: InfiniteData<{ total: number; items: Source[] }>) => ({
  total: data.pages.at(0)?.total,
  items: data.pages.flatMap((page) => page.items.map(Automations.ofTrigger)),
})

export function useAutomationLists(spaceId: string | undefined) {
  const { client } = RouterContext.useRouterContext()
  const filter = spaceId ? { spaceId } : {}
  const options = { placeholderData: keepPreviousData, select: listOf }
  const webhooks = { ...Pages.webhooks(client, filter), refetchInterval: refreshEvery }
  return {
    schedules: useInfiniteQuery({ ...Pages.schedules(client, filter), ...options }),
    webhooks: useInfiniteQuery({ ...webhooks, ...options }),
  }
}

// oxlint-disable-next-line ren/no-comments -- One automation of a space by its address: a slug, or the ID of a webhook, which old webhook links and webhooks made before automations had one trigger use.
export function useAutomation(spaceId: string, handle: string) {
  const { client, queryClient, api } = RouterContext.useRouterContext()
  const matches = (item: Source) => item.spaceId === spaceId && (item.slug === handle || item.id === handle)
  const select = (items: ReadonlyArray<Source>) => items.find(matches) ?? null
  const lists = triggerLists(client, spaceId)
  const schedule = useQuery({ ...lists.schedule, select })
  const webhook = useQuery({ ...lists.webhook, select })
  const loading = schedule.isPending || webhook.isPending
  const item =
    schedule.data ??
    webhook.data ??
    (loading
      ? Seed.fromList(queryClient, [api.schedule.list.queryKey(), api.webhook.list.queryKey()], matches).initialData()
      : undefined)
  if (item) return { automation: Automations.ofTrigger(item), loading: false, failed: false }
  return {
    automation: undefined,
    loading,
    failed: schedule.isError || webhook.isError,
  }
}

export type AppPreset = Readonly<ReturnType<typeof useAppPresets>[number]>

// oxlint-disable-next-line ren/no-comments -- The webhooks that the apps a space reaches declare, and whether the space has turned each one on already.
export function useAppPresets(spaceId: string) {
  const { api, client } = RouterContext.useRouterContext()
  const enabled = spaceId !== ""
  const profiles = Pages.all(["app-profile", "presets", spaceId], client["app-profile"].list, { spaceId })
  const appIds = new Set(useQuery({ ...profiles, enabled }).data?.map((profile) => profile.appId))
  const active = useQuery({ ...triggerLists(client, spaceId).webhook, enabled }).data
  const on = new Set(active?.flatMap(({ preset }) => (preset ? [Automations.presetKey(preset)] : [])))
  const apps = useQueries({ queries: [...appIds].map((idOrSlug) => api.app.get.queryOptions({ idOrSlug })) })
  return apps.flatMap(({ data }) => {
    if (!data) return []
    return Object.entries(data.webhooks ?? {}).map(([preset, { name, description, message }]) => {
      const appId = data.id
      const turnedOn = on.has(Automations.presetKey({ appId, preset }))
      return { appId, preset, appName: data.name, name, description, message, turnedOn }
    })
  })
}

const failed = (what: string) => (error: unknown) => {
  reportFailure(what)(error)
  throw error
}

const fresh = { staleTime: 0, retry: false }

const testBody = () => JSON.stringify({ test: true, from: "Ren", sentAt: new Date().toISOString() })

const testOutcomes = {
  passed: "It would start a chat. Turn the automation on to run it.",
  ignored: "Its filter would skip this request.",
  rejected: "Ren would reject it: the signature did not match.",
  duplicate: "An earlier request had the same event ID.",
  answered: "A handshake would answer it.",
} as const

export type Saved = Pick<Source, "spaceId" | "slug">

export const editorLink = ({ spaceId, slug }: Saved, scope: { scoped: boolean }) =>
  linkOptions({
    to: scope.scoped ? "/spaces/$spaceId/automations/$slug" : "/automations/$spaceId/$slug",
    params: { spaceId, slug },
  })

// oxlint-disable-next-line ren/no-comments -- Writes a draft to the one schedule or webhook of an automation. Its kind and its space are set when it is made.
export function useAutomationActions() {
  const { api, client, platform, queryClient } = RouterContext.useRouterContext()
  const write = RouterContext.useWrite()
  const copy = useCopy()
  const reveal = (id: string) =>
    write(api.webhook.revealSigningSecret, { id }).catch(failed("Couldn’t read the secret"))
  const switchActive = async (item: Source, { active }: Pick<Draft, "active">) => {
    const id = item.id
    if ("preset" in item) {
      const mode = Webhooks.modeChange(item, { active })
      if (mode) await write(api.webhook.update, mode)
    } else if (active ? item.status === "paused" : item.status === "active")
      await write(active ? api.schedule.resume : api.schedule.pause, { id })
  }
  const archive = (item: Source) =>
    "preset" in item ? write(api.webhook.archive, { id: item.id }) : write(api.schedule.archive, { id: item.id })
  const save = async (submission: ReturnType<typeof Automations.prepare>): Promise<Saved> => {
    const { draft, when, automation, name, message, agentId } = submission
    const finish = (item: Source, undo: () => Promise<Source>) => {
      const activate = (next: Source) => switchActive(next, draft)
      const pending =
        !automation && "preset" in item && draft.fallback
          ? write(api.webhook.update, { id: item.id, fallbackUserId: draft.fallback }).then(activate)
          : activate(item)
      return pending.catch(async (error: unknown) => {
        await undo().catch(() => undefined)
        throw error
      })
    }
    if (!automation) {
      const { spaceId, target } = draft
      const lists = triggerLists(client, spaceId)
      const taken = await Promise.all([
        queryClient.query({ ...lists.schedule, ...fresh }),
        queryClient.query({ ...lists.webhook, ...fresh }),
      ])
      const slug = Automations.freeSlug(name, new Set(taken.flat().map((item) => item.slug)))
      const base = { spaceId, slug, ...(agentId && { agentId }) }
      const preset = draft.trigger?.preset
      const created = when
        ? await write(api.schedule.create, { ...base, name, message, when, ...(target !== "new-chat" && { target }) })
        : await write(api.webhook.create, {
            ...base,
            source: preset ? { _tag: "preset", ...preset } : { _tag: "custom", name, message, parser: {} },
          })
      await finish(created, () => archive(created))
      return { spaceId, slug }
    }
    const revise = async <T extends Source>(
      item: T,
      fields: Partial<T>,
      update: (input: Partial<T> & { id: string }) => Promise<Source>,
      forced: Partial<T> = {},
    ) => {
      const patch = { ...Automations.changedFields(item, fields), ...forced }
      const keys: Array<keyof T> = Struct.keys(patch)
      if (!keys.length) return switchActive(item, draft)
      const updated = await update({ id: item.id, ...patch })
      return finish(updated, () => {
        const restore = keys.filter((key) => key !== "message" || item.message !== null)
        const undo: Partial<T> = Struct.pick(item, restore)
        return update({ id: item.id, ...undo })
      })
    }
    const item = automation.source
    if ("preset" in item) {
      const forced = draft.runAsMe ? { agentId } : {}
      await revise(
        item,
        Automations.webhookUpdate(item, submission),
        (input) => write(api.webhook.update, input),
        forced,
      )
    } else if (when) {
      const fields = { name, message, agentId, when, target: draft.target }
      await revise(item, fields, (input) => write(api.schedule.update, input))
    }
    return { spaceId: item.spaceId, slug: item.slug }
  }

  const testing = useMutation({
    mutationFn: async ({ source }: Automation) => {
      const started = { description: "It shows in Run history in a moment." }
      const id = source.id
      if (!("preset" in source)) {
        await write(api.schedule.run, { id }).catch(failed("Couldn’t start a test run"))
        return toast.success("Test run started", started)
      }
      const signature = Webhooks.signatureOf(source)
      if (signature.kind === "header") {
        const revealed = await reveal(id)
        const command = `curl -X POST '${source.url}' -H 'content-type: application/json' -H '${signature.header}: ${revealed.secret}' -d '${testBody()}'`
        return copy?.(command, "Test command copied", "Run it in a terminal. Browsers can’t send the auth header.")
      }
      if (signature.kind !== "none")
        return toast.error("This webhook only takes signed requests", {
          description: "Send a test from the app that calls it.",
        })
      if (!platform.fetch) return
      const sent = await platform
        .fetch(source.url, { method: "POST", headers: { "content-type": "application/json" }, body: testBody() })
        .catch(failed("Couldn’t send a test request"))
      if (!sent.ok) return toast.error("The webhook didn’t take the test request", { description: `${sent.status}` })
      if (source.mode === "live") return toast.success("Test request sent", started)
      const result = await write(api.webhook.test, { id }).catch(failed("Couldn’t check the test request"))
      const outcome = result.items.at(0)?.outcome
      return toast.success("Test request recorded", {
        description: outcome ? testOutcomes[outcome] : "It shows in Run history.",
      })
    },
  })

  return {
    save,
    switchActive,
    archive,
    remove: ({ source, name }: Automation) =>
      archive(source).then(() => toast.success(`${name} deleted`), failed("Couldn’t delete the automation")),
    setActive: ({ source, name, active }: Automation) =>
      switchActive(source, { active: !active }).then(
        () => toast.success(`${name} is ${active ? "off" : "on"}`),
        reportFailure("Couldn’t switch the automation"),
      ),
    test: testing.mutate,
    testing: testing.isPending,
    duplicate: (automation: Automation, onOpen?: (saved: Saved) => void) => {
      const original = Automations.draftOf(automation, automation.source.spaceId, localTimeZone())
      const draft = { ...original, name: `${automation.name} copy`, active: false }
      return save(Automations.prepare(draft)).then((saved) => {
        toast.success(`${automation.name} duplicated`)
        onOpen?.(saved)
      }, reportFailure("Couldn’t duplicate the automation"))
    },
    copyJson: (automation: Automation) => copy?.(Automations.json(automation), "Copied as JSON"),
  }
}

export const requestList = (
  api: Runtime.Context["api"],
  webhookId: string,
  outcome?: WebhookRequestOutcome,
  pageSize = 50,
) => ({
  ...api["webhook-request"].list.queryOptions({ webhookId, page: 1, pageSize, ...(outcome && { outcome }) }),
  refetchInterval: refreshEvery,
})
