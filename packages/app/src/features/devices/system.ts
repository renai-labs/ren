import type { DeviceInfo } from "@ren/client"

export const systemName: Record<DeviceInfo["os"], string> = { macos: "macOS", linux: "Linux" }

export const command = "ren device connect"

// oxlint-disable-next-line ren/no-comments -- The owner chooses these when they connect a computer, and later on the page of the device.
export const switches = [
  {
    key: "keepsCheckpoints",
    title: "Keep a copy of unpushed work",
    description:
      "Ren keeps a copy of work that is not pushed yet, so a chat can go on when this computer sleeps. It leaves out ignored files and .env files, but not keys in other files of the repository.",
  },
  {
    key: "letsAgentsMove",
    title: "Let agents move chats",
    description: "An agent can move its chat to or from this computer. When this is off, only people can move chats.",
  },
] as const

// oxlint-disable-next-line ren/no-comments -- What the owner accepts, first when they connect a computer and again for each space that they allow.
export const warnings = {
  commands: "Everyone in a space that you allow can run commands on this computer, as you.",
  logins:
    "They can use your files, your GitHub and Claude logins, and every site you’re signed in to in a browser connected to browse.",
  secrets:
    "Commands can read your passwords and keys on this computer, and everyone in the space can see what they print.",
}
