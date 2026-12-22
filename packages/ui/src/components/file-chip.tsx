import type { ReactNode } from "react"
import { IconCopy, IconFolderOpen } from "@tabler/icons-react"
import { cn } from "cn"
import { ContextMenu, ContextMenuContent, contextAction, ContextMenuTrigger } from "#components/context-menu"
import { Tooltip, TooltipContent, TooltipTrigger } from "#components/tooltip"

export function FileChip(props: {
  path: string
  children: ReactNode
  onOpen?: (() => void) | undefined
  onCopy?: (() => void) | undefined
  className?: string | undefined
}) {
  const { path, children, onOpen, onCopy, className } = props
  const disabled = !onOpen && !onCopy
  const trigger = (
    <button
      type="button"
      data-slot="file-chip"
      aria-label={path}
      disabled={disabled}
      onClick={onOpen}
      className={cn(
        "rounded-sm font-mono underline decoration-muted-foreground/60 decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring/50 enabled:cursor-pointer in-data-[slot=message-scroller-content]:rounded-(--ui-r-sm)",
        className,
      )}
    />
  )
  return (
    <ContextMenu disabled={disabled}>
      <Tooltip>
        <ContextMenuTrigger render={<TooltipTrigger delay={500} render={trigger} />}>{children}</ContextMenuTrigger>
        <TooltipContent className="max-w-[480px] font-mono break-all">{path}</TooltipContent>
      </Tooltip>
      <ContextMenuContent>
        {contextAction("Copy path", IconCopy, onCopy)}
        {contextAction("Open in Files", IconFolderOpen, onOpen)}
      </ContextMenuContent>
    </ContextMenu>
  )
}
