import { cn } from "cn"
import { ResourceIcons } from "../lib/resource-icons.js"

type Kind = keyof typeof ResourceIcons.kinds

export function iconSeed(text: string) {
  let seed = 7
  for (let index = 0; index < text.length; index++) seed = (seed * 31 + text.charCodeAt(index)) >>> 0
  return seed
}

export function defaultIcon(kind: Kind, name: string, description?: string | null) {
  const text = `${name} ${description ?? ""}`.toLowerCase().replaceAll(/[-_]/gu, " ")
  const topic = ResourceIcons.topics.find((each) => each[0].test(text))
  const tiles = ResourceIcons.fallbackTiles
  return {
    icon: topic?.[1] ?? ResourceIcons.kinds[kind],
    tile: topic?.[2] ?? tiles[iconSeed(name) % tiles.length] ?? tiles[0],
  }
}

export function DefaultIcon(props: {
  kind: Kind
  name: string
  description?: string | null | undefined
  tile?: string | undefined
  className?: string | undefined
}) {
  const fallback = props.tile
    ? { icon: ResourceIcons.kinds[props.kind], tile: props.tile }
    : defaultIcon(props.kind, props.name, props.description)
  return (
    <span
      aria-hidden
      data-slot="resource-icon"
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-lg text-white",
        fallback.tile,
        props.className,
      )}
    >
      <fallback.icon className="size-1/2" stroke={1.75} />
    </span>
  )
}
