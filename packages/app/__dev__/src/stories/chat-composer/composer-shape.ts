import type { GitHostListing } from "@ren/client"
import type { Play } from "../../kit/play.js"

export const ids = {
  me: "usr_01M8A7MYNSJVW4BMJ39W6H0WHC",
  engineering: "spc_01M8BC4QA84ZWS2AFJ95WW89GK",
  general: "spc_01M8A7MYPNFBJFSVFP6BQCXJH8",
  factory: "spc_01M8BC4VV9MZM69ZWNH3W3VKWC",
  modelsChat: "ses_01M8BD3PYSGQ42B0NVHZTMYG23",
  chat: "ses_01M8BEHYK7K898QET03YXT23GB",
} as const

export const keys = {
  profiles: `GET /spaces/${ids.engineering}/profiles`,
  models: `GET /sessions/${ids.modelsChat}/models?spaceId=${ids.engineering}`,
} as const

export const quoteSamples = [
  "The 40-character limit covers the whole name, id included. A long title is cut short so the id always stays.",
  "Retry three times with exponential backoff, then mark the delivery failed.",
  "Signups fell after the launch spike, but activation held at 21%.",
] as const

export const pastedLog = [
  "2026-11-28T09:12:04.118Z INFO  brain  session ses_01M8BEHYK7K898QET03YXT23GB resumed after sleep",
  "2026-11-28T09:12:04.120Z INFO  tunnel socket state=open rtt=0ms",
  "2026-11-28T09:12:04.402Z WARN  outbox flushing 1 message (msg_01M8BEJ2Q7) to a socket with no heartbeat",
  "2026-11-28T09:12:06.405Z ERROR outbox no ack for msg_01M8BEJ2Q7 after 2003ms",
  "Error: write EPIPE",
  "    at afterWriteDispatched (node:internal/stream_base_commons:160:15)",
  "    at writeGeneric (node:internal/stream_base_commons:151:3)",
  "    at Socket._writeGeneric (node:net:952:11)",
  "    at Socket._write (node:net:964:8)",
  "    at Outbox.flush (packages/chat/src/outbox.ts:88:19)",
  "2026-11-28T09:12:06.410Z INFO  tunnel reconnecting attempt=1 delay=500ms",
  "2026-11-28T09:12:06.917Z INFO  tunnel socket state=open rtt=41ms",
].join("\n")

export const repositoryListing: GitHostListing[] = [
  {
    kind: "github",
    installed: true,
    repositories: [
      {
        kind: "github",
        url: "https://github.com/renai-labs/ren",
        name: "renai-labs/ren",
        description: "The product monorepo.",
      },
      {
        kind: "github",
        url: "https://github.com/renai-labs/web",
        name: "renai-labs/web",
        description: "Marketing site.",
      },
      {
        kind: "github",
        url: "https://github.com/renai-labs/mobile",
        name: "renai-labs/mobile",
        description: "iOS and Android app.",
      },
      { kind: "github", url: "https://github.com/renai-labs/sdk-python", name: "renai-labs/sdk-python" },
      {
        kind: "github",
        url: "https://github.com/renai-labs/evals",
        name: "renai-labs/evals",
        description: "Agent evaluations.",
      },
    ],
  },
]

export const typed = "Retry the webhook deliveries that failed last night and tell me which receivers still reject them"

export async function attachFiles(play: Play, names: ReadonlyArray<string>) {
  const input = await play.find("[data-slot=composer] input[type=file]")
  if (!(input instanceof HTMLInputElement)) throw new Error("play: the composer has no file input")
  const transfer = new DataTransfer()
  for (const name of names)
    transfer.items.add(new File(["week,signups\n2026-11-24,412\n".repeat(64)], name, { type: "text/csv" }))
  input.files = transfer.files
  input.dispatchEvent(new Event("change", { bubbles: true }))
  await play.wait(200)
}

export async function dragFiles(play: Play) {
  const transfer = new DataTransfer()
  transfer.items.add(new File(["x"], "launch-hero.png", { type: "image/png" }))
  window.dispatchEvent(new DragEvent("dragenter", { dataTransfer: transfer, bubbles: true }))
  await play.find("[data-slot=drop-overlay]")
}

export async function typeInComposer(play: Play, text: string) {
  const area = await play.find("[data-slot=composer] textarea", 8000)
  if (!(area instanceof HTMLTextAreaElement)) throw new Error("play: the composer has no textarea")
  area.focus()
  area.setSelectionRange(area.value.length, area.value.length)
  document.execCommand("insertText", false, text)
  await play.wait(150)
}
