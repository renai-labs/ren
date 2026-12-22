import { Spinner } from "@ren/ui/spinner"
import type { UseInfiniteQueryResult } from "@tanstack/react-query"
import { Button } from "@ren/ui/button"
import type { ReactNode } from "react"
import { onVisible } from "../lib/use-seen.js"

type Pages = Pick<
  UseInfiniteQueryResult,
  "hasNextPage" | "isFetchingNextPage" | "fetchNextPage" | "isFetchNextPageError"
>

export const pagination = (list: Pages) => ({
  more: list.hasNextPage,
  fetching: list.isFetchingNextPage,
  failed: list.isFetchNextPageError,
  onMore: () => {
    if (!list.isFetchingNextPage) void list.fetchNextPage()
  },
})

export function NextPage(props: { list: Pages }) {
  return <LoadMore {...pagination(props.list)} loading={props.list.isFetchingNextPage} />
}

export function LoadMore(props: {
  more: boolean
  loading?: boolean | undefined
  onMore: () => void
  failed?: boolean | undefined
  children?: ReactNode
}) {
  if (props.failed)
    return (
      <Button variant="outline" className="self-center" onClick={props.onMore}>
        Retry loading more
      </Button>
    )
  if (props.loading)
    return (
      props.children ?? (
        <div data-slot="load-more" className="flex justify-center py-2 text-muted-foreground">
          <Spinner />
        </div>
      )
    )
  if (!props.more) return null
  return <div aria-hidden className="h-px shrink-0" ref={onVisible("320px 0px", () => props.onMore())} />
}
