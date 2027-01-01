const child = Bun.spawn(process.argv.slice(2), {
  terminal: { cols: 200, rows: 50, data: (_terminal, data) => void process.stdout.write(data) },
})

void (async () => {
  for await (const keys of Bun.stdin.stream()) child.terminal?.write(keys)
})()

process.exit(await child.exited)
