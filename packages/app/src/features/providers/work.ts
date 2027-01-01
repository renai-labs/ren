export * as Work from "./work.js"

import type { ModelTypes } from "@ren/schema/model-types"
import { IconListCheck, IconMicrophone, IconMovie, IconPhoto, IconPhotoEdit, IconVolume } from "@tabler/icons-react"

export const kinds: Readonly<
  Partial<Record<ModelTypes.Type, { readonly title: string; readonly icon: typeof IconPhoto }>>
> = {
  image_generation: { title: "Make images", icon: IconPhoto },
  image_edit: { title: "Edit images", icon: IconPhotoEdit },
  video_generation: { title: "Make videos", icon: IconMovie },
  audio_speech: { title: "Make speech", icon: IconVolume },
  audio_transcription: { title: "Transcribe audio", icon: IconMicrophone },
  decisions: { title: "Decisions", icon: IconListCheck },
}

export const titleOf = (operation: ModelTypes.Type) => kinds[operation]?.title ?? operation
