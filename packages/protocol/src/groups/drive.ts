import { Drive } from "@ren/schema/drive"
import { WriteResult } from "@ren/schema/write-result"
import { HttpApiEndpoint, HttpApiGroup, OpenApi } from "effect/http-api"
import { ForbiddenError, InvalidRequestError, NotFoundError, UnavailableError } from "../errors.js"
import { Exposure } from "../exposure.js"
import { ActiveOrganization } from "../middleware/active-organization.js"
import { Authentication } from "../middleware/authentication.js"
import { Primitive } from "../primitive.js"

const scope =
  "Pass spaceId for a space’s drive; omit it for the organization’s drive. Every chat in scope reads the drive’s files on its environment, read-only. files.list, files.read and files.delete list, read and delete them."

export const DriveGroup = HttpApiGroup.make("drive")
  .add(
    Primitive.described(
      HttpApiEndpoint.post("drive.startUpload", "/drive/uploads", {
        payload: Drive.StartUploadInput,
        success: WriteResult.Upload,
        error: [NotFoundError, ForbiddenError, InvalidRequestError, UnavailableError],
      }),
      "Start a drive upload",
      `Get a form that uploads one file to a path of a drive: POST its fields, then the file as the field \`file\`, to uploadUrl before expiresAt. The file must be exactly size bytes. ${scope}`,
    ),
  )
  .add(
    Primitive.described(
      HttpApiEndpoint.get("drive.download", "/drive/file", {
        query: Drive.DownloadInput,
        success: Drive.Link,
        error: [NotFoundError, ForbiddenError, UnavailableError],
      }),
      "Download a drive file",
      `Get a link that downloads one file of a drive until expiresAt. ${scope}`,
    ),
  )
  .middleware(ActiveOrganization)
  .middleware(Authentication)
  .annotate(Exposure, "sdk")
  .annotateMerge(OpenApi.annotations({ title: "drive" }))
