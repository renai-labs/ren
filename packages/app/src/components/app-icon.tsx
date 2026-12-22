import { useState, type SyntheticEvent } from "react"
import { AvatarFallback, AvatarImage } from "@ren/ui/avatar"
import { cn } from "cn"
import { DefaultIcon, defaultIcon } from "./default-icon.js"

const sizes = {
  sm: "size-5 rounded-sm",
  md: "size-8 rounded-lg",
  lg: "size-10 rounded-lg",
  xl: "size-11 rounded-xl",
}

const isGlyph = (icon: string) => /lucide-static|\/skill-icons\/|@tabler\/icons|\/heroicons@/u.test(icon)

export const appTile = (app: Pick<Parameters<typeof AppIcon>[0], "name" | "description" | "icon">) =>
  !app.icon || isGlyph(app.icon) ? defaultIcon("app", app.name, app.description).tile : undefined

function usePhoto() {
  const [tiled, setTiled] = useState(false)
  const onLoad = ({ currentTarget }: SyntheticEvent<HTMLImageElement>) => {
    const { naturalWidth, naturalHeight } = currentTarget
    setTiled(naturalWidth < 64 || Math.abs(naturalWidth / naturalHeight - 1) > 0.1)
  }
  return { onLoad, className: tiled ? "bg-white object-contain p-[14%]" : "object-cover" }
}

export function AppAvatarImage(props: { src: string | undefined }) {
  const photo = usePhoto()
  return props.src && isGlyph(props.src) ? null : <AvatarImage src={props.src} alt="" {...photo} />
}

export function AppAvatarFallback(props: { name: string }) {
  const fallback = defaultIcon("app", props.name)
  return (
    <AvatarFallback className={cn("bg-none text-white", fallback.tile)}>
      <fallback.icon className="size-1/2" stroke={1.75} />
    </AvatarFallback>
  )
}

export function AppIcon(props: {
  name: string
  description?: string | null | undefined
  icon?: string | null | undefined
  size?: keyof typeof sizes | undefined
  className?: string | undefined
}) {
  const [failed, setFailed] = useState<string>()
  const photo = usePhoto()
  const size = sizes[props.size ?? "md"]
  const icon = props.icon && props.icon !== failed ? props.icon : undefined
  if (!icon)
    return (
      <DefaultIcon kind="app" name={props.name} description={props.description} className={cn(size, props.className)} />
    )
  const glyph = isGlyph(icon)
  const tile = appTile(props) ?? "overflow-hidden ring-1 ring-black/6 ring-inset dark:ring-white/8"
  return (
    <span
      aria-hidden
      data-slot="resource-icon"
      className={cn("flex shrink-0 items-center justify-center", tile, size, props.className)}
    >
      <img
        src={icon}
        alt=""
        draggable={false}
        loading="lazy"
        onLoad={glyph ? undefined : photo.onLoad}
        onError={() => setFailed(icon)}
        className={glyph ? "size-1/2 brightness-0 invert" : cn("size-full", photo.className)}
      />
    </span>
  )
}
