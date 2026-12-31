export * as TestDeviceHub from "./device-hub.js"

export const command = ["-c", `exec '${process.execPath}' -e "$HUB_SOURCE" expo-device-hub`] as const

export const picture = [0, 0, 0, 1, 0x67, 0x42, 0x00, 0x1f] as const

export const source = `
const simulatorID = process.env.HUB_SIMULATOR ?? ""
const consolePort = Number(process.env.HUB_CONSOLE_PORT ?? 0)
const serial = process.env.HUB_SERIAL || \`emulator-\${consolePort}\`
const state = { isBroken: false, isHeld: false, isBooted: process.env.HUB_IS_BOOTED === "1", pose: "portrait", night: "no", title: "Cart" }
const videos = new Set()
const encoder = new TextEncoder()

const log = (entry) => console.log(JSON.stringify(entry))

const joined = (...parts) => new Uint8Array(parts.flatMap((part) => [...part]))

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

const envelope = (tag, bytes) => {
  const header = new DataView(new ArrayBuffer(5))
  header.setUint32(0, bytes.length + 1)
  header.setUint8(4, tag)
  return joined(new Uint8Array(header.buffer), bytes)
}

if (consolePort && !process.env.HUB_SERIAL)
  Bun.listen({ hostname: "127.0.0.1", port: consolePort, socket: { data: () => undefined } })

const listed = (id, name, version) => ({ id, name, version, booted: state.isBooted, physical: false })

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

const simulatorTree = {
  screen: { width: 400, height: 800 },
  elements: [
    {
      id: "0.1",
      path: "0.1",
      label: "Password",
      value: "hunter2",
      role: "text field",
      type: "TextField",
      enabled: true,
      frame: { x: 40, y: 80, width: 200, height: 40 },
    },
  ],
}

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
          simulators: simulatorID ? [listed(simulatorID, "iPhone 17", "iOS 27.0")] : [],
          emulators: consolePort ? [{ ...listed(serial, "Pixel 9", "Android 16.0"), booted: true }] : [],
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
      case "POST /test/simulator":
        Object.assign(state, body)
        return Response.json({})
      case "POST /vendor/serve-sim/grid/api/start":
        while (state.isHeld) await Bun.sleep(10)
        if (state.isBroken) return new Response(null, { status: 500 })
        if (!state.isBooted) log({ booted: body.udid })
        state.isBooted = true
        return Response.json({ ok: true })
      case "POST /api/devices/shutdown":
        log({ shutdown: body.id })
        state.isBooted = false
        return Response.json({ ok: true })
      case \`GET /vendor/serve-sim/helper/\${simulatorID}/config\`:
        return Response.json({ width: 400, height: 800, orientation: state.pose })
      case \`GET /vendor/serve-sim/helper/\${simulatorID}/stream.avcc\`:
        if (!state.isBooted) return new Response(null, { status: 404 })
        return new Response(
          new ReadableStream({
            start(controller) {
              const sent = joined(envelope(4, [9]), envelope(1, [1, 100, 0, 31]), envelope(2, [7, 7]))
              controller.enqueue(sent.subarray(0, 8))
              controller.enqueue(sent.subarray(8))
            },
          }),
        )
      case "GET /vendor/serve-sim/helper/ws":
        server.upgrade(request, { data: { kind: "simulator" } })
        return undefined
      case "GET /vendor/serve-sim/ax":
        return new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(encoder.encode(\`:\\n\\ndata: \${JSON.stringify(simulatorTree)}\\n\\n\`))
            },
          }),
          { headers: { "content-type": "text/event-stream" } },
        )
    }
    log({ unapproved: at })
    return new Response("Expo Device Hub", { headers: { "content-type": "text/html" } })
  },
  websocket: {
    open(socket) {
      if (socket.data.kind === "simulator") return socket.send(new Uint8Array([0x83]))
      if (socket.data.kind === "input") return
      videos.add(socket)
      socket.send(emulatorFrame(true, new Uint8Array(${JSON.stringify(picture)})))
    },
    message(socket, message) {
      if (socket.data.kind === "input") return log({ input: JSON.parse(String(message)) })
      if (socket.data.kind === "simulator")
        log({ input: { tag: message[0], ...JSON.parse(new TextDecoder().decode(message.subarray(1))) } })
    },
    close(socket) {
      videos.delete(socket)
      if (socket.data.kind !== "video") log({ inputClosed: true })
    },
  },
})
log({ port: server.port })
`
