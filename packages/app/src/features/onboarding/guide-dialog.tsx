import { IconArrowUpRight, IconCopy } from "@tabler/icons-react"
import { Button } from "@ren/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@ren/ui/dialog"
import { Field, FieldLabel } from "@ren/ui/field"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@ren/ui/input-group"
import { toast } from "@ren/ui/sonner"
import { docsUrl } from "../../lib/links.js"
import { RouterContext } from "../../lib/router-context.js"

const steps = [
  { label: "Install the Ren CLI", value: "curl -fsSL https://useren.ai/install | bash" },
  { label: "Sign in", value: "ren login" },
  { label: "Pull your setup into .ren", value: "ren infra pull" },
  { label: "Preview the changes", value: "ren infra plan" },
  { label: "Apply them", value: "ren infra apply" },
]

function Step(props: { id: string; number: number; label: string; value: string }) {
  const write = RouterContext.useRouterContext().platform.writeClipboardText
  return (
    <Field>
      <FieldLabel htmlFor={props.id}>
        <span className="text-muted-foreground tabular-nums">{props.number}.</span>
        {props.label}
      </FieldLabel>
      <InputGroup>
        <InputGroupInput id={props.id} readOnly value={props.value} className="font-mono text-xs" />
        <InputGroupAddon align="inline-end">
          <InputGroupButton
            size="icon-xs"
            aria-label={`Copy step ${props.number}`}
            onClick={() =>
              void write?.(props.value).then(
                () => toast.success("Copied to clipboard"),
                () => toast.error("Couldn’t copy. Select the text and copy it yourself."),
              )
            }
          >
            <IconCopy />
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </Field>
  )
}

export function GuideDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { platform } = RouterContext.useRouterContext()
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage Ren as code</DialogTitle>
          <DialogDescription>
            Pull your organization into a .ren folder, edit its files, and apply the changes. Run each step in a
            terminal.
          </DialogDescription>
        </DialogHeader>
        <ol className="flex flex-col gap-4">
          {steps.map((step, index) => (
            <li key={step.value}>
              <Step id={`guide-infra-${index}`} number={index + 1} label={step.label} value={step.value} />
            </li>
          ))}
        </ol>
        <DialogFooter>
          <Button variant="ghost" onClick={() => platform.openExternal(`${docsUrl}/developers/iac/`)}>
            Read the guide
            <IconArrowUpRight data-icon="inline-end" />
          </Button>
          <DialogClose render={<Button />}>Done</DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
