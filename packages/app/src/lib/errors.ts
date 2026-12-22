import { ApiError } from "@ren/client"
import { toast } from "@ren/ui/sonner"
import { ErrorText } from "@ren/util/error-text"

export const errorStatus = ApiError.status

export const errorMessage = ErrorText.of

export const reportFailure = (title: string) => (error: unknown) =>
  toast.error(title, { description: errorMessage(error), duration: Infinity })

export const feedback = (success: string, failure: string, done?: () => void) => ({
  onSuccess: () => {
    toast.success(success)
    done?.()
  },
  onError: reportFailure(failure),
})
