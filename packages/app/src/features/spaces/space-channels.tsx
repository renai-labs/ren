import { useState } from "react"
import type { ChannelMappingCreateInput, ChannelMappingInfo } from "@ren/client"
import { useMutation, useSuspenseQuery } from "@tanstack/react-query"
import { IconLinkOff, IconPlus } from "@tabler/icons-react"
import { toast } from "@ren/ui/sonner"
import { Button } from "@ren/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@ren/ui/table"
import { AddChannelsDialog } from "../../components/add-channels-dialog.js"
import { ChannelMark } from "../../components/channel-mark.js"
import { LoadMore } from "../../components/load-more.js"
import { PageActions, TableCard, TableEmpty } from "../../components/page.js"
import { RowMenu } from "../../components/row-menu.js"
import { ToolbarSearch } from "../../components/toolbar-search.js"
import { errorMessage } from "../../lib/errors.js"
import { Search } from "@ren/schema/search"
import { useShown } from "../../lib/use-shown.js"
import { Channels } from "../../lib/channels.js"
import { useSpace } from "./use-space.js"
import { RouterContext } from "../../lib/router-context.js"
import { SpaceFrame } from "./space-frame.js"

function ChannelName(props: { provider: Channels.Provider; name: string }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <ChannelMark provider={props.provider} className="size-4 shrink-0" />
      <span className="truncate">{props.name}</span>
    </span>
  )
}

export function SpaceChannelsTab() {
  const { api } = RouterContext.useRouterContext()
  const space = useSpace()
  const mappings = useSuspenseQuery(api["channel-mapping"].list.queryOptions({ ...Channels.all, spaceId: space.id }))
    .data.items
  const installs = useSuspenseQuery(Channels.installsOptions(api)).data.items
  const create = useMutation({ ...api["channel-mapping"].create.mutationOptions() })
  const remove = useMutation({ ...api["channel-mapping"].remove.mutationOptions() })
  const [adding, setAdding] = useState(false)
  const [query, setQuery] = useState("")
  const shown = useShown(
    mappings.filter((mapping) =>
      Search.matches(query, Channels.label(mapping.provider, mapping.placeName), Channels.byId[mapping.provider].title),
    ),
  )
  const canLink = space.membershipId !== null || space.canUpdate
  const open = (next: boolean) => {
    create.reset()
    setAdding(next)
  }
  const saving = create.isPending
  const error = create.error
  const add = (picked: ReadonlyArray<ChannelMappingCreateInput>) =>
    Promise.all(picked.map((input) => create.mutateAsync({ ...input, spaceId: space.id }))).then(() => {
      toast.success(picked.length > 1 ? `${picked.length} channels linked` : "Channel linked")
      setAdding(false)
    })
  const unlink = (mapping: ChannelMappingInfo) =>
    remove.mutateAsync(
      { id: mapping.id },
      {
        onSuccess: () => toast.success(`${Channels.label(mapping.provider, mapping.placeName)} unlinked`),
        onError: (error) => toast.error("Couldn’t unlink the channel", { description: errorMessage(error) }),
      },
    )
  return (
    <div className="flex flex-1 flex-col gap-4">
      <SpaceFrame.Tools>
        <ToolbarSearch label="Search channels" value={query} onChange={setQuery} />
      </SpaceFrame.Tools>
      <PageActions>
        {canLink ? (
          <Button onClick={() => open(true)}>
            <IconPlus data-icon="inline-start" />
            Add channel
          </Button>
        ) : null}
      </PageActions>
      <TableCard>
        <Table className="table-fixed">
          <TableHeader>
            <TableRow>
              <TableHead>Channel</TableHead>
              {canLink ? (
                <TableHead className="w-15">
                  <span className="sr-only">Actions</span>
                </TableHead>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.items.length === 0 ? (
              <TableEmpty columns={canLink ? 2 : 1}>
                {Search.empty(query, "No channels yet. Link one so people can mention @Ren there.")}
              </TableEmpty>
            ) : null}
            {shown.items.map((mapping) => {
              const name = Channels.label(mapping.provider, mapping.placeName)
              return (
                <TableRow key={mapping.id}>
                  <TableCell>
                    <ChannelName provider={mapping.provider} name={name} />
                  </TableCell>
                  {canLink ? (
                    <TableCell>
                      <RowMenu
                        label={`${name} actions`}
                        items={[
                          {
                            label: "Unlink",
                            icon: IconLinkOff,
                            onSelect: () => unlink(mapping),
                            confirm: {
                              title: `Unlink ${name}?`,
                              description: `Mentions of @Ren there stop reaching ${space.name}.`,
                              action: "Unlink",
                            },
                          },
                        ]}
                      />
                    </TableCell>
                  ) : null}
                </TableRow>
              )
            })}
          </TableBody>
        </Table>
      </TableCard>
      <LoadMore more={shown.more} onMore={shown.next} />
      {adding ? (
        <AddChannelsDialog
          spaceId={space.id}
          installs={installs}
          saving={saving}
          error={error}
          onAdd={add}
          onClose={() => open(false)}
        />
      ) : null}
    </div>
  )
}
