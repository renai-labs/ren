// oxlint-disable-next-line eslint/no-restricted-imports -- this file is the toast @ren/ui provides; everything else imports it from here
import { Toaster as ToasterPrimitive, toast, type ToasterProps } from "sonner"
import {
  IconAlertCircleFilled,
  IconAlertTriangleFilled,
  IconCircleCheckFilled,
  IconInfoCircleFilled,
  IconLoader2,
  IconX,
} from "@tabler/icons-react"

function Toaster(props: ToasterProps) {
  return (
    <ToasterPrimitive
      closeButton
      icons={{
        success: <IconCircleCheckFilled className="text-chart-2" />,
        info: <IconInfoCircleFilled className="text-link" />,
        warning: <IconAlertTriangleFilled className="text-chart-3" />,
        error: <IconAlertCircleFilled className="text-chart-4" />,
        loading: <IconLoader2 className="animate-spin text-muted-foreground" />,
        close: <IconX className="size-3.5" />,
      }}
      toastOptions={{
        unstyled: true,
        classNames: {
          toast:
            "flex w-(--width) items-start gap-[10px] rounded-(--ui-r-panel) border border-(--ui-line-menu) bg-(--ui-card) p-[12px_40px_12px_12px] ui-text-small leading-(--text-sm--line-height) ui-ink-secondary [box-shadow:var(--ui-shadow-dialog)]!",
          icon: "relative mt-0.5 flex size-4 shrink-0 [&_svg]:size-[16px]",
          content: "flex min-w-0 flex-1 flex-col gap-0.5",
          title: "ui-label ui-leading-compact ui-ink-primary",
          description: "ui-caption ui-leading-compact ui-weight-normal",
          closeButton:
            "absolute top-[10px] right-[10px] flex ui-icon-button items-center justify-center ui-ink-muted ui-interactive! hover:bg-(--ui-control-hover) hover:ui-ink-primary focus-visible:[outline:1px_solid_var(--ui-accent)] focus-visible:outline-offset-[1px]",
          actionButton:
            "h-(--ui-ctl) shrink-0 self-center ui-round bg-(--ui-accent) p-[0_10px] ui-text-mini leading-(--text-xs--line-height) ui-weight-medium text-(--ui-accent-fg)",
          cancelButton:
            "h-(--ui-ctl) shrink-0 self-center ui-round ui-control-edge bg-(--ui-chip) p-[0_10px] ui-text-mini leading-(--text-xs--line-height) ui-weight-medium ui-ink-secondary ui-contact-shadow hover:bg-(--ui-control-hover) hover:ui-ink-primary",
        },
      }}
      {...props}
    />
  )
}

export { Toaster, toast }
