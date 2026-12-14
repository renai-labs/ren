import { toast } from "@ren/ui/sonner"
import { Platform } from "../platform/platform.js"
import { toastError } from "./errors.js"

export function useCopy() {
  const write = Platform.usePlatform().writeClipboardText
  return write
    ? (text: string, done: string) => void write(text).then(() => toast.success(done), toastError("Could not copy"))
    : undefined
}
