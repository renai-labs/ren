import { WorkerEntrypoint } from "cloudflare:workers"
import type { FrontDoor } from "./front-door.js"

export interface Props {
  readonly brain: string
  readonly generation: number
}

// oxlint-disable-next-line ren/no-comments -- Gets every request that `claude` sends out of its container, and gives it to the brain, which has the key.
export class ClaudeModel extends WorkerEntrypoint<FrontDoor.Bindings, Props> {
  override fetch(request: Request): Promise<Response> {
    const props = this.ctx.props
    return this.env.BRAIN_OBJECT.getByName(props.brain).modelRequest(request, props.generation)
  }
}

declare global {
  namespace Cloudflare {
    interface GlobalProps {
      mainModule: { readonly ClaudeModel: typeof ClaudeModel }
    }
  }
}
