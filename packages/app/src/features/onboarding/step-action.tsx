import { useState, type ReactNode } from "react"
import type { ChannelProvider } from "@ren/client"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { toast } from "@ren/ui/sonner"
import { Item, ItemMedia } from "@ren/ui/item"
import { Spinner } from "@ren/ui/spinner"
import { CustomAppDialog } from "../../components/custom-app-dialog.js"
import { ConfirmIdentityDialog, useIdentityCheck } from "../../components/confirm-identity-dialog.js"
import { InviteMembersDialog } from "../../components/invite-members-dialog.js"
import { ProfileDialog } from "../../components/profile-dialog.js"
import { AppRegistryLists } from "../../lib/app-registry.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"
import { githubUrl } from "../../lib/links.js"
import { OnboardingSteps } from "../../lib/onboarding-steps.js"
import { RewardToasts } from "../../lib/reward-toasts.js"
import { RouterContext } from "../../lib/router-context.js"
import { usePersonalSpace } from "../../lib/use-spaces.js"
import { GuideDialog } from "./guide-dialog.js"
import { ImportMemoryDialog } from "./import-memory-dialog.js"

export type Action = OnboardingSteps.Action | { readonly kind: "app"; readonly slug: string }

interface Row {
  readonly label: string
  readonly className: string
  readonly children: ReactNode
}

export function StepAction(props: Row & { action: Action }) {
  const action = props.action
  if (action.kind === "star") return <StarAction row={props} />
  if (action.kind === "app") return <AppAction slug={action.slug} row={props} />
  if (action.kind === "chat")
    return (
      <Item
        render={
          <Link
            to="/"
            search={{ prompt: action.prompt, draft: action.draft }}
            target="_blank"
            rel="noopener"
            aria-label={`${props.label} (opens in a new tab)`}
          />
        }
        className={props.className}
      >
        {props.children}
      </Item>
    )
  if (action.kind === "channel") return <ChannelAction provider={action.provider} row={props} />
  if (action.kind === "automation")
    return (
      <Item
        render={<Link to="/automations/new" search={{ trigger: action.trigger }} aria-label={props.label} />}
        className={props.className}
      >
        {props.children}
      </Item>
    )
  return <DialogAction kind={action.kind} row={props} />
}

function RowButton(props: { row: Row; pending?: boolean; onClick: () => void }) {
  return (
    <Item
      render={
        // oxlint-disable-next-line react/forbid-elements -- the whole checklist row is the button, as in Activity; a Button would add padding and a fill
        <button
          type="button"
          aria-label={props.row.label}
          aria-busy={props.pending}
          disabled={props.pending}
          onClick={props.onClick}
        />
      }
      className={props.row.className}
    >
      {props.row.children}
      {props.pending ? (
        <ItemMedia variant="icon" className="text-muted-foreground">
          <Spinner />
        </ItemMedia>
      ) : null}
    </Item>
  )
}

function StarAction(props: { row: Row }) {
  const { api, platform } = RouterContext.useRouterContext()
  const complete = useMutation(api.onboarding.complete.mutationOptions())
  return (
    <RowButton
      row={props.row}
      onClick={() => {
        platform.openExternal(githubUrl)
        complete.mutate({ step: "github.starred" })
      }}
    />
  )
}

function ChannelAction(props: { provider: ChannelProvider; row: Row }) {
  const context = RouterContext.useRouterContext()
  const api = context.api
  const start = useMutation(api["channel-connect"]["channel-install"].start.mutationOptions())
  const identity = useIdentityCheck(props.provider)
  const title = Channels.byId[props.provider].title
  const connect = () =>
    start.mutate(
      { provider: props.provider },
      {
        onSuccess: (result) => {
          RewardToasts.remember(context)
          context.platform.redirect?.(result.redirectUrl)
        },
        onError: (error) =>
          toast.error(`Couldn’t connect ${title}`, { description: errorMessage(error), duration: Infinity }),
      },
    )
  return (
    <>
      <RowButton
        row={props.row}
        pending={start.isPending}
        onClick={() => (identity.required ? identity.setAsking(true) : connect())}
      />
      <ConfirmIdentityDialog
        open={identity.asking}
        onOpenChange={identity.setAsking}
        returnTo={identity.returnTo}
        onConfirmed={() => {
          identity.setAsking(false)
          connect()
        }}
      />
    </>
  )
}

function AppAction(props: { slug: string; row: Row }) {
  const { api } = RouterContext.useRouterContext()
  const registry = useQuery(AppRegistryLists.bySlugs(api, OnboardingSteps.appSlugs))
  const appId = registry.data?.items.find((app) => app.slug === props.slug)?.id
  const personal = usePersonalSpace().space
  const [open, setOpen] = useState(false)
  return (
    <>
      <RowButton
        row={props.row}
        onClick={() => {
          if (registry.isPending) return
          if (appId) return setOpen(true)
          if (registry.isError)
            return toast.error("Couldn’t load the apps", { description: "Reload the page to try again." })
          toast.error("This app isn’t available on this server", {
            description: "Pick another app from the list, or ask an admin to add it.",
          })
        }}
      />
      {open && appId ? (
        <ProfileDialog
          appId={appId}
          from={
            personal && {
              spaceId: personal.id,
              name: personal.name,
              members: personal.memberCount,
              private: true,
            }
          }
          onClose={() => setOpen(false)}
        />
      ) : null}
    </>
  )
}

function DialogAction(props: { kind: "import-memory" | "invite" | "custom-app" | "infra"; row: Row }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <RowButton row={props.row} onClick={() => setOpen(true)} />
      {props.kind === "custom-app" && open ? <CustomAppDialog onClose={() => setOpen(false)} /> : null}
      {props.kind === "import-memory" ? <ImportMemoryDialog open={open} onOpenChange={setOpen} /> : null}
      {props.kind === "invite" && open ? <InviteMembersDialog open onOpenChange={setOpen} /> : null}
      {props.kind === "infra" ? <GuideDialog open={open} onOpenChange={setOpen} /> : null}
    </>
  )
}
