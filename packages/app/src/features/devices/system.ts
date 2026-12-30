import type { DeviceInfo } from "@ren/client"

export const systemName: Record<DeviceInfo["os"], string> = { macos: "macOS", linux: "Linux" }

export const command = "ren device connect"

// oxlint-disable-next-line ren/no-comments -- What the owner accepts, first when they connect a computer and again for each space that they allow.
export const warnings = {
  commands: "Everyone in a space that you allow can run commands on this computer, as you.",
  logins:
    "They can use your files, your GitHub and Claude logins, and every site you’re signed in to in a browser connected to browse.",
  secrets:
    "Commands can read your passwords and keys on this computer, and everyone in the space can see what they print.",
}
