import { DurableObject } from "cloudflare:workers"

export class BrainObject extends DurableObject {
  // oxlint-disable-next-line ren/no-comments -- Cloudflare refuses a worker whose modules need more than 1 second of CPU to load. The brain needs about that, so it loads with the first request, where the limit does not count.
  readonly brain = import("./object-brain.js")
    .then((module) => module.ObjectBrain.make(this.ctx, this.env))
    .catch((error: unknown) => {
      // oxlint-disable-next-line ren/no-comments -- Without a reset, every later request would get this failure again until the object leaves the memory.
      this.ctx.abort(`The brain did not load: ${String(error)}`)
      throw error
    })

  override async fetch(request: Request) {
    return (await this.brain).fetch(request)
  }

  async modelRequest(request: Request, generation: number) {
    return (await this.brain).modelRequest(request, generation)
  }

  override async alarm() {
    return (await this.brain).alarm()
  }
}
