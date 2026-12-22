import { type ComponentProps, lazy, Suspense } from "react"
import { Spinner } from "#components/spinner"

const PierreDiffList = lazy(() =>
  import("../lib/pierre-diff-list.js").then((module) => ({ default: module.PierreDiffList })),
)

function DiffList(props: ComponentProps<typeof PierreDiffList>) {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="text-muted-foreground" />
        </div>
      }
    >
      <PierreDiffList {...props} />
    </Suspense>
  )
}

export { DiffList }
