import { ApiError } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { ErrorText } from "@ren/util/error-text"

export const errorStatus = ApiError.status

export const errorMessage = ErrorText.of

export const toastError = (title: string) => (error: unknown) =>
  toast.error(title, { description: errorMessage(error) })
