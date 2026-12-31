export * as TestDeviceHub from "./device-hub.js"

export const command = ["-c", `exec '${process.execPath}' -e "$HUB_SOURCE" expo-device-hub`] as const

export const picture = [0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f] as const

export const source = `
const consolePort = Number(process.env.HUB_CONSOLE_PORT ?? 0)
const serial = process.env.HUB_SERIAL || \`emulator-\${consolePort}\`
const state = { pose: "portrait", night: "no", title: "Cart" }
const videos = new Set()

const log = (entry) => console.log(JSON.stringify(entry))

const emulatorFrame = (isKey, bytes) => {
  const header = new DataView(new ArrayBuffer(16))
  header.setUint32(0, 0x53454d55)
  header.setUint8(4, 1)
  header.setUint8(5, isKey ? 1 : 0)
  header.setBigUint64(8, 40_000n)
  const frame = new Uint8Array(16 + bytes.length)
  frame.set(new Uint8Array(header.buffer))
  frame.set(bytes, 16)
  return frame
}

if (consolePort && !process.env.HUB_SERIAL)
  Bun.listen({ hostname: "127.0.0.1", port: consolePort, socket: { data: () => undefined } })

const listed = (id, name, version) => ({ id, name, version, booted: true, physical: false })

const emulatorTree = () => ({
  ok: true,
  screen: { width: 1000, height: 2000 },
  nodes: [
    ["", "", "", "android.widget.FrameLayout", 0, 0, 1000, 2000],
    [state.title, "", "com.shop:id/title", "android.widget.TextView", 100, 100, 500, 200],
    ["hunter2", "Password", "com.shop:id/password", "android.widget.EditText", 100, 300, 900, 400],
  ].map(([text, contentDescription, resourceId, className, left, top, right, bottom], index) => ({
    id: String(index),
    text,
    contentDescription,
    resourceId,
    className,
    packageName: "com.shop",
    bounds: { left, top, right, bottom },
  })),
})

const server = Bun.serve({
  port: Number(process.env.HUB_PORT ?? 0),
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(request, server) {
    const url = new URL(request.url)
    const at = \`\${request.method} \${url.pathname}\`
    const body = request.method === "POST" ? await request.json() : undefined
    const isEmulator = url.searchParams.get("device") === serial
    switch (at) {
      case "GET /api/devices":
        return Response.json({
          simulators: [],
          emulators: consolePort ? [listed(serial, "Pixel 9", "Android 16.0")] : [],
        })
      case "POST /test/frames":
        for (let index = 0; index < body.count; index += 1)
          for (const socket of videos) socket.send(emulatorFrame(false, new Uint8Array(body.byteLength).fill(index)))
        return Response.json({ viewerCount: videos.size })
      case "POST /test/drop":
        for (const socket of videos) socket.close()
        return Response.json({})
      case "POST /test/title":
        state.title = body.title
        return Response.json({})
      case "POST /vendor/serve-emu/api/uimode":
        state.night = body.night
        log({ night: body.night })
        return Response.json({ ok: true, night: state.night })
      case "GET /vendor/serve-emu/api/uimode":
        return Response.json({ ok: true, night: state.night })
      case "POST /vendor/serve-emu/api/apps/force-stop":
        log({ forceStopped: body.packageName })
        return Response.json({ ok: true, output: "" })
      case "POST /vendor/serve-emu/api/apps/launch":
        log({ launched: body.packageName })
        return Response.json({ ok: body.packageName === "com.shop", output: "" })
      case "GET /vendor/serve-emu/ws":
        if (!isEmulator) break
        server.upgrade(request, { data: { kind: url.searchParams.get("video") === "0" ? "input" : "video" } })
        return undefined
      case "GET /vendor/serve-emu/api":
        return Response.json({ serial, pose: state.pose })
      case "POST /vendor/serve-emu/api/orientation":
        state.pose = body.orientation
        log({ orientation: body.orientation })
        return Response.json({ ok: true })
      case "GET /vendor/serve-emu/api/accessibility":
        return Response.json(emulatorTree())
      case "POST /api/devices/shutdown":
        log({ shutdown: body.id })
        return Response.json({ ok: true })
    }
    log({ unapproved: at })
    return new Response("Expo Device Hub", { headers: { "content-type": "text/html" } })
  },
  websocket: {
    open(socket) {
      if (socket.data.kind === "input") return
      videos.add(socket)
      socket.send(emulatorFrame(true, new Uint8Array(${JSON.stringify(picture)})))
    },
    message(socket, message) {
      if (socket.data.kind === "input") return log({ input: JSON.parse(String(message)) })
    },
    close(socket) {
      videos.delete(socket)
      if (socket.data.kind !== "video") log({ inputClosed: true })
    },
  },
})
log({ port: server.port })
`
