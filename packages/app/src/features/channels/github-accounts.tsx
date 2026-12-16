import { useState } from "react"
import type { GitHubAccountMember, GitHubAccountStatus } from "@ren/client"
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query"
import { getRouteApi } from "@tanstack/react-router"
import { IconAlertCircle, IconCircleCheck, IconLock } from "@tabler/icons-react"
import { Alert, AlertDescription, AlertTitle } from "@ren/ui/alert"
import { Badge } from "@ren/ui/badge"
import { Button } from "@ren/ui/button"
import { Loading } from "@ren/ui/loading"
import { toast } from "@ren/ui/sonner"
import { Spinner } from "@ren/ui/spinner"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { ChannelMark } from "../../components/channel-mark.js"
import { ConfirmDialog } from "../../components/confirm-dialog.js"
import { ConfirmIdentityDialog } from "../../components/confirm-identity-dialog.js"
import { LoadMore } from "../../components/load-more.js"
import {
  Row,
  Rows,
  RowsSample,
  Section,
  TableCard,
  TableEmpty,
  TableSample,
  useShapeId,
} from "../../components/page.js"
import { PersonAvatar } from "../../components/person-avatar.js"
import { Platform } from "../../platform/platform.js"
import { canAdministerOptions } from "../../lib/auth.js"
import { Channels } from "../../lib/channels.js"
import { errorMessage } from "../../lib/errors.js"
import { RouterContext } from "../../lib/router-context.js"
import { useMe } from "../../lib/use-me.js"

const route = getRouteApi("/_authed/_shell/settings/channels/$provider")

const bot = "@renagent"

const appeared = "animate-in duration-200 ease-out fade-in-0 slide-in-from-top-1 motion-reduce:slide-in-from-top-0"

export function GitHubAccounts() {
  const search = route.useSearch()
  const { auth } = RouterContext.useRouterContext()
  const admin = useQuery(canAdministerOptions(auth))
  return (
    <>
      {search.denied ? (
        <Alert variant="destructive">
          <IconLock />
          <AlertTitle>You don’t have access to this Ren organization.</AlertTitle>
          <AlertDescription>Ask an admin for an invite.</AlertDescription>
        </Alert>
      ) : null}
      <YourAccount />
      {admin.data === true && !search.denied ? <MemberAccounts /> : null}
    </>
  )
}

const accountsUrl = (appUrl: string, organizationId: string) =>
  `${appUrl}/settings/channels/github?tab=accounts&org=${encodeURIComponent(organizationId)}`

const linkErrors: Readonly<Record<string, string>> = {
  access_denied: "You cancelled on GitHub. Your GitHub link didn’t change.",
  account_already_linked_to_different_user: "This GitHub account is linked to another Ren account.",
  unable_to_link_account: "Ren couldn’t link this GitHub account. Check that it has a verified email on GitHub.",
}

const accountDescription = (state: { readonly linked: boolean; readonly installed: boolean | undefined }) => {
  if (state.linked)
    return `Ren recognizes you by this account when you mention ${bot} on GitHub, in every Ren organization you belong to.`
  if (state.installed === false)
    return "Your admin connects repositories in the Repositories tab. Link here so Ren knows which GitHub user you are."
  return `Link GitHub to sign in to Ren, use GitHub in your personal spaces, and be recognized when you mention ${bot}. This applies across your Ren organizations. It does not install Ren on repositories.`
}

function YourAccount() {
  const { api, auth } = RouterContext.useRouterContext()
  const platform = Platform.usePlatform()
  const search = route.useSearch()
  const navigate = route.useNavigate()
  const me = useMe()
  const shapeId = useShapeId("github-account")
  const status = useQuery(api["github-account"].get.queryOptions())
  const installed = useQuery({
    ...Channels.installsOptions(api),
    select: (installs) => installs.items.some((install) => install.provider === "github"),
  })
  const unlink = useMutation(api["github-account"].unlink.mutationOptions())
  const [redirecting, setRedirecting] = useState(false)
  const [confirming, setConfirming] = useState<"link" | "unlink">()
  const [unlinking, setUnlinking] = useState(false)
  const [failed, setFailed] = useState<string>()
  const go = () => {
    const back = accountsUrl(platform.appUrl, me.organization.id)
    setRedirecting(true)
    setFailed(undefined)
    void auth
      .linkSocial({ provider: "github", callbackURL: `${back}&linked=true`, errorCallbackURL: back })
      .then((result) => {
        if (!result.error) return
        setRedirecting(false)
        setFailed(result.error.message ?? "Couldn’t start linking. Try again.")
      })
  }
  const start = (recent: boolean) => (recent ? go() : setConfirming("link"))
  const remove = () =>
    unlink.mutateAsync(undefined, {
      onSuccess: () => {
        toast.success("GitHub unlinked")
        void navigate({ search: (previous) => ({ ...previous, linked: undefined, error: undefined }), replace: true })
      },
      onError: (error) =>
        toast.error("Couldn’t unlink GitHub", { description: errorMessage(error), duration: Infinity }),
    })
  const found = status.data
  return (
    <Section
      title="Your GitHub account"
      description={accountDescription({ linked: Boolean(found?.linked), installed: installed.data })}
    >
      {search.error ? (
        <Alert variant="destructive" className={appeared}>
          <IconAlertCircle />
          <AlertTitle>Couldn’t link GitHub</AlertTitle>
          <AlertDescription>{linkErrors[search.error] ?? "Ren couldn’t link GitHub. Try again."}</AlertDescription>
        </Alert>
      ) : null}
      {search.linked && found?.linked ? (
        <Alert className={appeared}>
          <IconCircleCheck />
          <AlertTitle>GitHub linked</AlertTitle>
          <AlertDescription>Try mentioning {bot} again on GitHub.</AlertDescription>
        </Alert>
      ) : null}
      {failed ? (
        <Alert variant="destructive">
          <IconAlertCircle />
          <AlertTitle>Couldn’t start linking</AlertTitle>
          <AlertDescription>{failed}</AlertDescription>
        </Alert>
      ) : null}
      <Loading id={shapeId} loading={status.isPending} label="Loading your GitHub account">
        {found ? (
          <AccountRow
            status={found}
            connecting={redirecting}
            onLink={() => start(found.recentSignIn)}
            onUnlink={() => (found.recentSignIn ? setUnlinking(true) : setConfirming("unlink"))}
          />
        ) : (
          <RowsSample count={1} />
        )}
      </Loading>
      {status.isError ? (
        <Alert variant="destructive">
          <IconAlertCircle />
          <AlertTitle>Couldn’t load your GitHub account</AlertTitle>
          <AlertDescription>{errorMessage(status.error)}</AlertDescription>
        </Alert>
      ) : null}
      {found ? (
        <ConfirmIdentityDialog
          open={confirming !== undefined}
          onOpenChange={(open) => {
            if (!open) setConfirming(undefined)
          }}
          returnTo={accountsUrl(platform.appUrl, me.organization.id)}
          onConfirmed={() => {
            const next = confirming
            setConfirming(undefined)
            if (next === "link") go()
            if (next === "unlink") setUnlinking(true)
          }}
        />
      ) : null}
      <ConfirmDialog
        open={unlinking}
        onOpenChange={setUnlinking}
        confirmation={{
          title: "Unlink GitHub?",
          description: `Remove GitHub sign-in and personal GitHub access across your Ren organizations? Ren will match your GitHub mentions only by your public GitHub email. Repository installations won’t change.`,
          action: "Unlink GitHub",
          working: "Unlinking…",
        }}
        onConfirm={remove}
      />
    </Section>
  )
}

function AccountRow(props: {
  status: GitHubAccountStatus
  connecting: boolean
  onLink: () => void
  onUnlink: () => void
}) {
  const mark = <ChannelMark provider="github" className="size-5" />
  if (!props.status.configured)
    return (
      <Rows>
        {[
          <Row
            key="account"
            media={mark}
            title="GitHub linking isn’t available"
            description="This Ren server isn’t set up for GitHub sign-in. Ask whoever runs it to configure the GitHub App."
          />,
        ]}
      </Rows>
    )
  const linked = props.status.linked
  if (linked)
    return (
      <Rows>
        {[
          <Row
            key="account"
            media={mark}
            title={linked.login ? `@${linked.login}` : "GitHub account"}
            badge={<Badge variant="secondary">Linked</Badge>}
            description={`Ren runs as you when you mention ${bot}. You can also sign in to Ren with GitHub.`}
          >
            <Button variant="outline" size="sm" onClick={props.onUnlink}>
              Unlink
            </Button>
          </Row>,
        ]}
      </Rows>
    )
  return (
    <Rows>
      {[
        <Row
          key="account"
          media={mark}
          title="Not linked"
          description={`Ren recognizes your ${bot} mentions only when your public GitHub email is your Ren email.`}
        >
          <Button size="sm" disabled={props.connecting} onClick={props.onLink}>
            {props.connecting ? <Spinner data-icon="inline-start" /> : null}
            {props.connecting ? "Connecting…" : "Link GitHub account"}
          </Button>
        </Row>,
      ]}
    </Rows>
  )
}

const pageSize = 50

function MemberAccounts() {
  const { client } = RouterContext.useRouterContext()
  const me = useMe()
  const shapeId = useShapeId("github-members")
  const list = useInfiniteQuery({
    queryKey: ["github-member", "list", me.organization.id] as const,
    queryFn: (context) =>
      client["github-member"].list({ page: context.pageParam, pageSize }, { signal: context.signal }),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
  })
  const first = list.data?.pages.at(0)
  const members = (list.data?.pages ?? []).flatMap((page) => page.items)
  return (
    <Section
      title="Member accounts"
      description="Who in this organization has linked GitHub. Only admins see this. Each person links their own account."
      action={
        first ? (
          <span className="text-sm text-muted-foreground tabular-nums">
            {first.linked} of {first.total} linked
          </span>
        ) : null
      }
    >
      {list.isError ? (
        <Alert variant="destructive">
          <IconAlertCircle />
          <AlertTitle>Couldn’t load member accounts</AlertTitle>
          <AlertDescription>{errorMessage(list.error)}</AlertDescription>
        </Alert>
      ) : null}
      <Loading id={shapeId} loading={list.isPending} label="Loading member accounts">
        {list.isPending ? (
          <TableSample columns={["Member", "GitHub account", "Status"]} />
        ) : (
          <MembersTable members={members} you={me.user.id} />
        )}
      </Loading>
      <LoadMore more={list.hasNextPage} loading={list.isFetchingNextPage} onMore={() => void list.fetchNextPage()} />
    </Section>
  )
}

function MembersTable(props: { members: ReadonlyArray<GitHubAccountMember>; you: string }) {
  return (
    <TableCard>
      <Table className="table-fixed">
        <TableHeader>
          <TableRow>
            <TableHead className="w-2/5">Member</TableHead>
            <TableHead>GitHub account</TableHead>
            <TableHead className="w-32">Status</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {props.members.length === 0 ? <TableEmpty columns={3}>No members</TableEmpty> : null}
          {props.members.map((member) => (
            <TableRow key={member.userId}>
              <TableCell>
                <span className="flex min-w-0 items-center gap-3">
                  <PersonAvatar name={member.name} image={member.image ?? undefined} />
                  <span className="truncate">{member.name}</span>
                  {member.userId === props.you ? <span className="text-xs text-muted-foreground">You</span> : null}
                </span>
              </TableCell>
              <TableCell className="truncate text-muted-foreground">
                {member.login ? `@${member.login}` : "—"}
              </TableCell>
              <TableCell>
                {member.linked ? (
                  <Badge variant="secondary">Linked</Badge>
                ) : (
                  <span className="text-sm text-muted-foreground">Not linked</span>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </TableCard>
  )
}
