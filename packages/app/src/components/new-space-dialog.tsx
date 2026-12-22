import { FormDialogContent } from "./form-dialog-content.js"
import { InputField, OptionalNote } from "./action-form.js"
import { useNavigate } from "@tanstack/react-router"
import { Dialog } from "@ren/ui/dialog"
import { toast } from "@ren/ui/sonner"
import { reportFailure } from "../lib/errors.js"
import { RouterContext } from "../lib/router-context.js"

export function NewSpaceDialog(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate()
  const create = RouterContext.useAction((api) => api.space.create)
  const onError = reportFailure("Could not create the space")
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <FormDialogContent
        title="New space"
        description="You join it as its first member."
        submit="Create space"
        pending={create.isPending}
        fields="group"
        onSubmit={(_, read) =>
          create.mutate(
            { name: read("name"), description: read("description") },
            {
              onSuccess: (space) => {
                props.onOpenChange(false)
                toast.success(`Created ${space.name}`)
                void navigate({ to: "/spaces/$spaceId", params: { spaceId: space.id } })
              },
              onError,
            },
          )
        }
      >
        <InputField label="Name" id="space-name" name="name" required placeholder="My space" />
        <OptionalNote
          label="Description"
          id="space-description"
          name="description"
          placeholder="What does this space work on?"
        />
      </FormDialogContent>
    </Dialog>
  )
}
