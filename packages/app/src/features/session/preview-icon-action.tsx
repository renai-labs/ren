import type { Icon } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@ren/ui/tooltip"

export function PreviewIconAction(props: { icon: Icon; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={props.label}
            disabled={props.disabled === true}
            className="text-muted-foreground"
            onClick={props.onClick}
          />
        }
      >
        <props.icon />
      </TooltipTrigger>
      <TooltipContent>{props.label}</TooltipContent>
    </Tooltip>
  )
}
