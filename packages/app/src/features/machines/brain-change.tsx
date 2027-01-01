import { useState } from "react"
import type {
  MachineProviderInfo,
  SessionHandChoice,
  SessionHandOffer,
  SpaceBrainChangePreview,
  SpaceInfo,
} from "@ren/client"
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
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { Row, Rows } from "../../components/page.js"
import { Choice } from "../../components/settings-shared.js"
import { errorMessage } from "../../lib/errors.js"
import { plural } from "../../lib/format.js"
import { Offers } from "../../lib/offers.js"
import { RouterContext } from "../../lib/router-context.js"
import { useOffers } from "../../lib/use-offers.js"

function Facts(props: SpaceBrainChangePreview) {
  const losing = props.withFiles.length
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
  ].filter((fact) => fact.count > 0)
  if (facts.length === 0 && losing === 0) return null
  return (
    <ul className="flex flex-col gap-2 text-sm">
      {facts.map((fact) => (
        <li key={fact.text}>
          <span className="font-medium">{plural(fact.count, "chat")}</span> {fact.text}
        </li>
      ))}
      {losing > 0 ? (
        <li className="text-destructive">
          <span className="font-medium">{plural(losing, "chat")}</span>
          {props.archivedWithFiles > 0 ? `, ${props.archivedWithFiles} of them archived,` : ""}{" "}
          {losing === 1 ? "has" : "have"} files on the brain’s machine. The switch deletes them. Ask{" "}
          {losing === 1 ? "it" : "them"} to push first.
        </li>
      ) : null}
    </ul>
  )
}

function Preview(props: { looked: UseQueryResult<SpaceBrainChangePreview, unknown> }) {
  const looked = props.looked
  return (
    <>
      {looked.data ? <Facts {...looked.data} /> : null}
      {looked.isPending ? <Spinner /> : null}
      {looked.isError ? (
        <Alert>
          <IconAlertCircle />
          <AlertTitle className="font-normal">Couldn’t read what the switch does to the chats</AlertTitle>
          <AlertDescription>
            {errorMessage(looked.error)}
            <Button variant="outline" size="sm" disabled={looked.isFetching} onClick={() => void looked.refetch()}>
              Try again
            </Button>
          </AlertDescription>
        </Alert>
      ) : null}
    </>
  )
}

function CommandsRow(props: {
  to: MachineProviderInfo
  devices: { readonly offers: ReadonlyArray<SessionHandOffer>; readonly loading: boolean }
  hand: SessionHandChoice | undefined
  onPick: (hand: SessionHandChoice | undefined) => void
}) {
  const reason = `${props.to.title} can’t run them itself`
  return (
    <Rows>
      {[
        <Row
          key="hand"
          title="Run commands on"
          description={
            props.devices.loading || props.hand
              ? `${reason}.`
              : `${reason}, and this Ren has no other machine. Add one in Machines first.`
          }
        >
          <Choice
            label="Run commands on"
            options={props.devices.offers.map((offer) => ({ value: Offers.keyOf(offer.hand), label: offer.name }))}
            value={props.hand ? Offers.keyOf(props.hand) : ""}
            disabled={!props.hand}
            onChange={(value) =>
              props.onPick(props.devices.offers.find((offer) => Offers.keyOf(offer.hand) === value)?.hand)
            }
          />
        </Row>,
      ]}
    </Rows>
  )
}

const needsHandAt = (to: MachineProviderInfo, space: SpaceInfo, preview: SpaceBrainChangePreview | undefined) =>
  to.brain === "NeedsHand" &&
  (space.defaultHand.placement === "colocated" ||
    (preview !== undefined && preview.onOwnHand + preview.archivedOnOwnHand + preview.withFiles.length > 0))

// oxlint-disable-next-line ren/no-comments -- What a change of the brain does to the chats of the space, before it starts. A provider that runs no commands itself needs another machine for the chats that use the brain's.
export function ChangeBrainDialog(props: { space: SpaceInfo; to: MachineProviderInfo; onClose: () => void }) {
  const { api } = RouterContext.useRouterContext()
  const queryClient = useQueryClient()
  // oxlint-disable-next-line ren/no-comments -- Never an answer from an earlier opening: the person agrees to lose the files that they see here.
  const looked = useQuery({
    ...api["space-brain"].preview.queryOptions({ id: props.space.id }),
    staleTime: 0,
    gcTime: 0,
  })
  const preview = looked.data
  const change = useMutation(api["space-brain"].change.mutationOptions())
  const devices = useOffers(props.space.id)
  const needsHand = needsHandAt(props.to, props.space, preview)
  const offers = devices.offers.filter(
    (offer) => offer.hand.placement === "standard" || offer.hand.placement === "remote",
  )
  const [picked, setPicked] = useState<SessionHandChoice>()
  const hand = picked ?? offers.at(0)?.hand
  const losing = preview?.withFiles ?? []
  const canStart = preview && !change.isPending && (!needsHand || hand)
  const start = () =>
    change.mutate(
      {
        id: props.space.id,
        brain: { provider: props.to.id, machineTemplateId: null },
        leaveFilesOf: losing,
        ownHandTo: needsHand ? hand : undefined,
      },
      {
        onSuccess: (updated) => {
          queryClient.setQueryData(api.space.get.queryOptions({ idOrSlug: props.space.id }).queryKey, updated)
          props.onClose()
        },
        onError: (error) => {
          toast.error("Couldn’t change the brain", { description: errorMessage(error), duration: Infinity })
          void looked.refetch()
        },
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
        <Preview looked={looked} />
        {needsHand ? (
          <CommandsRow to={props.to} devices={{ offers, loading: devices.loading }} hand={hand} onPick={setPicked} />
        ) : null}
        <DialogFooter>
          <DialogClose render={<Button variant="ghost" />} disabled={change.isPending}>
            Cancel
          </DialogClose>
          <Button variant={losing.length > 0 ? "destructive" : "default"} disabled={!canStart} onClick={start}>
            {change.isPending ? <Spinner data-icon="inline-start" /> : null}
            {losing.length > 0 ? "Delete files and switch" : `Switch to ${props.to.title}`}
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
        <AlertDescription>
          {props.space.compute.waitsForSave
            ? "A brain can’t save its chats right now, so Ren tries again for up to 10 minutes. Nothing is deleted before they are saved."
            : "Messages wait until every chat has its new brain."}
        </AlertDescription>
      </Alert>
    )
  if (!last || (last.isChanged && last.problems.length === 0)) return null
  return (
    <Alert>
      <IconAlertCircle />
      <AlertTitle className="font-normal">
        {props.space.name} {last.isChanged ? "runs" : "still runs"} on {props.titleOf(props.space.brain.provider)}
      </AlertTitle>
      <AlertDescription>
        {last.isChanged ? "Ren couldn’t confirm everything about the old brain. " : ""}
        {last.problems.join(" ")}
      </AlertDescription>
    </Alert>
  )
}
