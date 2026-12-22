import { IconCopy } from "@tabler/icons-react"
import { AttachmentTrigger } from "@ren/ui/attachment"
import { actionButton } from "../../components/action-form.js"
import { CodeBlock, CodeBlockContent } from "@ren/ui/code-block"
import { Dialog, DialogPanel, DialogFooter, DialogTrigger } from "@ren/ui/dialog"
import { FileAttachment } from "./attachments.js"
import { plural } from "../../lib/format.js"
import { useCopy } from "../../lib/use-copy.js"

export function PastedChip(props: {
  text: string
  disabled?: boolean | undefined
  onEdit?: (() => void) | undefined
  onRemove?: (() => void) | undefined
}) {
  const chip = (
    <FileAttachment
      file={{ name: "pasted.txt" }}
      title="Pasted text"
      actionLabel="pasted text"
      description={plural(props.text.split("\n").length, "line")}
      disabled={props.disabled}
      onRemove={props.onRemove}
    >
      {props.onEdit ? (
        <AttachmentTrigger
          aria-label="Show pasted text in the message"
          disabled={props.disabled}
          onClick={props.onEdit}
        />
      ) : (
        <DialogTrigger render={<AttachmentTrigger aria-label="Open pasted text" />} />
      )}
    </FileAttachment>
  )
  const copy = useCopy()
  if (props.onEdit) return chip
  return (
    <Dialog>
      {chip}
      <DialogPanel layout="wide" title="Pasted text">
        <CodeBlock>
          <CodeBlockContent wrap className="max-h-[60dvh]">
            {props.text}
          </CodeBlockContent>
        </CodeBlock>
        {copy ? (
          <DialogFooter>
            {actionButton("Copy", () => copy(props.text, "Text copied"), {
              icon: IconCopy,
              className: "text-muted-foreground",
            })}
          </DialogFooter>
        ) : null}
      </DialogPanel>
    </Dialog>
  )
}
