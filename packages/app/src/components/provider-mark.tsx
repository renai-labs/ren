import { cn } from "cn"

export function ProviderMark(props: {
  provider: string
  logo?: string | undefined
  letter?: boolean | undefined
  className?: string | undefined
}) {
  if (props.logo)
    return (
      <span
        aria-hidden
        className={cn("size-4 shrink-0 bg-current mask-contain mask-center mask-no-repeat", props.className)}
        // oxlint-disable-next-line react/forbid-dom-props -- the mask is the logo's address, which the inference service gives as data
        style={{ maskImage: `url("${props.logo}")` }}
      />
    )
  if (!props.letter) return null
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-sm bg-muted text-xs font-medium uppercase",
        props.className,
      )}
    >
      {props.provider.charAt(0)}
    </span>
  )
}
