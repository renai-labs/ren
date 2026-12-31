export * as ObjectSocket from "./object-socket.js"

import type { PreviewDoor } from "../preview-door.js"

export const accept: PreviewDoor.Accept = (_, protocol, handlers) => {
  const { 0: client, 1: server } = new WebSocketPair()
  server.accept()
  server.binaryType = "arraybuffer"
  server.addEventListener("message", (event) =>
    handlers.message(typeof event.data === "string" ? event.data : new Uint8Array(event.data)),
  )
  server.addEventListener("close", (event) => handlers.closed(event.code, event.reason))
  server.addEventListener("error", () => handlers.closed(1011, ""))
  handlers.opened({ send: (data) => server.send(data), close: (code, reason) => server.close(code, reason) })
  return new Response(null, {
    status: 101,
    webSocket: client,
    ...(protocol && { headers: { "sec-websocket-protocol": protocol } }),
  })
}
