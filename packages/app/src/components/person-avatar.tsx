import { ResourceAvatar } from "./resource-avatar.js"
import { iconSeed } from "./default-icon.js"
import { initials } from "../lib/format.js"

const sizes = { 4: "size-4", 5: "size-5", 6: "size-6", 7: "size-7", 8: "size-8", 9: "size-9" }
const tones = [
  "[--portrait:var(--color-blue-400)]",
  "[--portrait:var(--color-violet-400)]",
  "[--portrait:var(--color-fuchsia-400)]",
  "[--portrait:var(--color-pink-400)]",
  "[--portrait:var(--color-red-400)]",
  "[--portrait:var(--color-amber-400)]",
  "[--portrait:var(--color-zinc-400)]",
]

export function PersonAvatar(props: {
  name: string
  image?: string | null | undefined
  size?: keyof typeof sizes | undefined
  title?: string | undefined
}) {
  const name = props.name.trim()
  const [first, last] = initials(name)
  const tone = tones[iconSeed(name.toLowerCase()) % tones.length]
  return (
    <ResourceAvatar
      icon={props.image}
      title={props.title}
      className={sizes[props.size ?? 5]}
      person
      fallbackClassName={tone}
      fallback={
        first ? (
          <span>
            {first}
            {last ? <span data-initial="">{last}</span> : null}
          </span>
        ) : null
      }
    />
  )
}
