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

export function PreviewStopDialog(props: { name: string; others: number; onStop: () => void; onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : props.onClose())}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Stop {props.name}?</DialogTitle>
          <DialogDescription>
            {props.others === 1 ? "Another person has" : `${props.others} other people have`} it open. It stops for
            everyone, and unsaved changes in the app are lost.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            variant="destructive"
            onClick={() => {
              props.onStop()
              props.onClose()
            }}
          >
            Stop {props.name}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
