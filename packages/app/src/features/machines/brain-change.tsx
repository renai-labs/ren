import { useState } from "react"
import type { MachineProviderInfo, SpaceInfo } from "@ren/client"
import { IconAlertCircle } from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Row, Rows } from "../../components/page.js"
import { Choice, type ChoiceOption } from "../../components/settings-shared.js"
import { errorMessage } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { RouterContext } from "../../lib/router-context.js"

const standardMachine = "standard"

function Facts(props: { working: number; keepHand: number; onOwnHand: number }) {
  const facts = [
    {
      count: props.working,
      text:
        props.working === 1
          ? "is working. It stops for a moment and goes on."
          : "are working. They stop for a moment and go on.",
    },
    {
      count: props.keepHand,
      text: props.keepHand === 1 ? "keeps its machine and its files." : "keep their machine and their files.",
    },
    {
      count: props.onOwnHand,
      text: `${props.onOwnHand === 1 ? "uses" : "use"} the brain’s machine, which is deleted with its files. Ask ${props.onOwnHand === 1 ? "it" : "them"} to push first.`,
    },
  ].filter((fact) => fact.count > 0)
  if (facts.length === 0) return null
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {facts.map((fact) => (
        <li key={fact.text}>
          <span className="font-medium">{plural(fact.count, "chat")}</span> {fact.text}
        </li>
      ))}
    </ul>
  )
}

// oxlint-disable-next-line ren/no-comments -- What a change of the brain does to the chats of the space, before it starts. A provider that runs no commands itself needs another machine for the chats that use the brain's.
export function ChangeBrainDialog(props: {
  space: SpaceInfo
  to: MachineProviderInfo
  machines: ReadonlyArray<ChoiceOption<string>>
  onClose: () => void
}) {
  const { api } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  const preview = useQuery({ ...api["space-brain"].preview.queryOptions({ id: props.space.id }), staleTime: 0 }).data
  const change = useMutation(api["space-brain"].change.mutationOptions())
  const isOnBrain = props.space.defaultHand.placement === "colocated" || Boolean(preview?.onOwnHand)
  const needsHand = props.to.brain === "NeedsHand" && isOnBrain
  const [hand, setHand] = useState(standardMachine)
  const start = () =>
    change.mutate(
      {
        id: props.space.id,
        brain: { provider: props.to.id, machineTemplateId: null },
        files: "leave",
        ...(needsHand && {
          ownHandTo:
            hand === standardMachine ? { placement: "standard" } : { placement: "remote", machineTemplateId: hand },
        }),
      },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(api.space.get.queryOptions({ idOrSlug: props.space.id }).queryKey, updated)
          props.onClose()
        },
        onError: (error) =>
          toast.error("Couldn’t change the brain", { description: errorMessage(error), duration: Infinity }),
      },
    )
  return (
    <Dialog open onOpenChange={(open) => (open || change.isPending ? undefined : props.onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Run {props.space.name} on {props.to.title}?
          </DialogTitle>
          <DialogDescription>
            The space keeps its people, chats and settings. Only the brain changes, and messages wait until it has.
          </DialogDescription>
        </DialogHeader>
        {preview ? <Facts {...preview} /> : <Spinner />}
        {needsHand ? (
          <Rows>
            {[
              <Row key="hand" title="Run commands on" description={`${props.to.title} can’t run them itself.`}>
                <Choice
                  label="Run commands on"
                  options={[{ value: standardMachine, label: "Ren’s standard machine" }, ...props.machines]}
                  value={hand}
                  onChange={setHand}
                />
              </Row>,
            ]}
          </Rows>
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />} disabled={change.isPending}>
            Cancel
          </DialogClose>
          <Button disabled={!preview || change.isPending} onClick={start}>
            {change.isPending ? <Spinner data-icon="inline-start" /> : null}
            Switch to {props.to.title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function BrainChangeNotice(props: { space: SpaceInfo; titleOf: (provider: string | null) => string }) {
  const running = props.space.compute.brainChange
  const last = props.space.compute.lastBrainChange
  if (running)
    return (
      <Alert>
        <Spinner />
        <AlertTitle className="font-normal">Switching to {props.titleOf(running.to)}</AlertTitle>
        <AlertDescription>Messages wait until every chat has its new brain.</AlertDescription>
      </Alert>
    )
  if (!last || last.isChanged) return null
  return (
    <Alert>
      <IconAlertCircle />
      <AlertTitle className="font-normal">
        {props.space.name} still runs on {props.titleOf(props.space.brain.provider)}
      </AlertTitle>
      <AlertDescription>
        Couldn’t copy the files of {plural(last.chatsNotCopied, "chat")}. {last.problems.join(" ")} All chats work as
        before.
      </AlertDescription>
    </Alert>
  )
}
