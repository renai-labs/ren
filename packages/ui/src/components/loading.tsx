import type { ReactNode } from "react"

// oxlint-disable-next-line ren/no-comments -- While loading, the children are the section's skeleton: the real components with placeholder content, so it takes the space the content will. `[data-loading]` in styles/index.css draws it as quiet bars, with no measuring and no script.
export function Loading(props: {
  children: ReactNode
  loading?: boolean | undefined
  label?: string | undefined
  className?: string | undefined
}) {
  const loading = props.loading ?? true
  const label = props.label ?? "Loading"
  return (
    <>
      {loading ? (
        <span role="status" aria-label={label} className="sr-only">
          {label}
        </span>
      ) : null}
      <div data-slot="loading" data-loading={loading ? "" : undefined} inert={loading} className={props.className}>
        {props.children}
      </div>
    </>
  )
}
