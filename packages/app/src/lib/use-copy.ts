import { toast } from "@ren/ui/sonner"
import { Platform } from "../platform/platform.js"
import { reportFailure } from "./errors.js"

export function useCopy(failure = "Could not copy") {
  const write = Platform.usePlatform().writeClipboardText
  if (!write) return
  return (text: string, done: string, description?: string) =>
    void write(text).then(() => toast.success(done, { description }), reportFailure(failure))
}

export function useCopyLink() {
  const copy = useCopy("Could not copy the link")
  return copy && ((url: string) => copy(url, "Link copied", url))
}
