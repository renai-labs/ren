import type * as Types from "./types.js"
import { ClientError } from "./client-error.js"

export interface ClientOptions {
  readonly baseUrl: string
  readonly fetch?: typeof globalThis.fetch | undefined
  readonly headers?: RequestInit["headers"]
}

export interface RequestOptions {
  readonly signal?: AbortSignal
  readonly headers?: RequestInit["headers"]
  /** Reports every chunk a streaming response receives, including keepalive comments that yield no event. */
  readonly onActivity?: () => void
}

interface RequestDescriptor {
  readonly method: string
  readonly path: string
  readonly query?: Record<string, unknown>
  readonly headers?: Record<string, unknown>
  readonly body?: unknown
  readonly binaryBody?: true
  readonly successStatus: number
  readonly declaredStatuses: ReadonlyArray<number>
  readonly empty: boolean
}

export function make(options: ClientOptions) {
  const fetch = options.fetch ?? globalThis.fetch

  const prepare = (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    // A leading slash would replace any path prefix on baseUrl, so join relative to it.
    const baseUrl = new URL(options.baseUrl)
    if (!baseUrl.pathname.endsWith("/")) baseUrl.pathname += "/"
    const url = new URL(descriptor.path.slice(1), baseUrl)
    for (const [key, value] of Object.entries(descriptor.query ?? {})) appendQuery(url.searchParams, key, value)
    const headers = new Headers(options.headers)
    for (const [key, value] of Object.entries(descriptor.headers ?? {})) {
      if (value !== undefined && value !== null) headers.set(key, String(value))
    }
    for (const [key, value] of new Headers(requestOptions?.headers)) headers.set(key, value)
    if (descriptor.body !== undefined && !headers.has("content-type"))
      headers.set("content-type", descriptor.binaryBody ? "application/octet-stream" : "application/json")
    return {
      url,
      init: {
        method: descriptor.method,
        headers,
        ...(requestOptions?.signal !== undefined && { signal: requestOptions.signal }),
        ...(descriptor.body !== undefined && {
          body: descriptor.binaryBody ? (descriptor.body as BodyInit) : JSON.stringify(descriptor.body),
        }),
      } satisfies RequestInit,
    }
  }

  const execute = async (descriptor: RequestDescriptor, requestOptions?: RequestOptions) => {
    try {
      const prepared = prepare(descriptor, requestOptions)
      return await fetch(prepared.url, prepared.init)
    } catch (cause) {
      throw new ClientError("Transport", { cause })
    }
  }

  const responseError = async (response: Response, descriptor: RequestDescriptor): Promise<never> => {
    if (descriptor.declaredStatuses.includes(response.status))
      throw declared((await json(response)) as DeclaredErrorBody)
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnexpectedStatus", { cause: { status: response.status }, detail: String(response.status) })
  }

  const request = async <A>(descriptor: RequestDescriptor, requestOptions?: RequestOptions): Promise<A> => {
    const response = await execute(descriptor, requestOptions)
    if (response.status !== descriptor.successStatus) return responseError(response, descriptor)
    if (descriptor.empty) {
      try {
        await response.body?.cancel()
      } catch {}
      return undefined as A
    }
    return (await json(response)) as A
  }

  return {
    health: {
      get: (requestOptions?: RequestOptions) =>
        request<Types.HealthGetOutput>(
          { method: "GET", path: `/health`, successStatus: 200, declaredStatuses: [], empty: false },
          requestOptions,
        ),
    },
    me: {
      get: (requestOptions?: RequestOptions) =>
        request<Types.MeGetOutput>(
          { method: "GET", path: `/me`, successStatus: 200, declaredStatuses: [401], empty: false },
          requestOptions,
        ),
      requestDeletion: (requestOptions?: RequestOptions) =>
        request<Types.MeRequestDeletionOutput>(
          { method: "POST", path: `/me/deletion`, successStatus: 204, declaredStatuses: [401, 409], empty: true },
          requestOptions,
        ),
    },
    invitation: {
      preview: (input: Types.InvitationPreviewInput, requestOptions?: RequestOptions) =>
        request<Types.InvitationPreviewOutput>(
          {
            method: "GET",
            path: `/invitations/${encodeURIComponent(input.id)}/preview`,
            successStatus: 200,
            declaredStatuses: [],
            empty: false,
          },
          requestOptions,
        ),
    },
    space: {
      list: (input: Types.SpaceListInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceListOutput>(
          {
            method: "GET",
            path: `/spaces`,
            query: { joined: input["joined"], kind: input["kind"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.SpaceGetInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceGetOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.SpaceCreateInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceCreateOutput>(
          {
            method: "POST",
            path: `/spaces`,
            body: { name: input["name"], slug: input["slug"], description: input["description"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.SpaceUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceUpdateOutput>(
          {
            method: "PATCH",
            path: `/spaces/${encodeURIComponent(input.id)}`,
            body: {
              factory: input["factory"],
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              brainScope: input["brainScope"],
              brain: input["brain"],
              hand: input["hand"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.SpaceArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceArchiveOutput>(
          {
            method: "DELETE",
            path: `/spaces/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      shutdown: (input: Types.SpaceShutdownInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceShutdownOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/shutdown`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-member": {
      list: (input: Types.SpaceMemberListInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceMemberListOutput>(
          {
            method: "GET",
            path: `/space-members`,
            query: {
              spaceId: input["spaceId"],
              userId: input["userId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.SpaceMemberCreateInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceMemberCreateOutput>(
          {
            method: "POST",
            path: `/space-members`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.SpaceMemberArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceMemberArchiveOutput>(
          {
            method: "DELETE",
            path: `/space-members/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-join-request": {
      list: (input: Types.SpaceJoinRequestListInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceJoinRequestListOutput>(
          {
            method: "GET",
            path: `/space-join-requests`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.SpaceJoinRequestCreateInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceJoinRequestCreateOutput>(
          {
            method: "POST",
            path: `/space-join-requests`,
            body: { spaceId: input["spaceId"], note: input["note"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      approve: (input: Types.SpaceJoinRequestApproveInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceJoinRequestApproveOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/approve`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      decline: (input: Types.SpaceJoinRequestDeclineInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceJoinRequestDeclineOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/decline`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      cancel: (input: Types.SpaceJoinRequestCancelInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceJoinRequestCancelOutput>(
          {
            method: "POST",
            path: `/space-join-requests/${encodeURIComponent(input.id)}/cancel`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "space-invite-link": {
      get: (input: Types.SpaceInviteLinkGetInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceInviteLinkGetOutput>(
          {
            method: "GET",
            path: `/spaces/${encodeURIComponent(input.id)}/invite-link`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      reset: (input: Types.SpaceInviteLinkResetInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceInviteLinkResetOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/invite-link/reset`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "join-link": {
      preview: (input: Types.JoinLinkPreviewInput, requestOptions?: RequestOptions) =>
        request<Types.JoinLinkPreviewOutput>(
          {
            method: "GET",
            path: `/join-links/${encodeURIComponent(input.token)}/preview`,
            successStatus: 200,
            declaredStatuses: [401],
            empty: false,
          },
          requestOptions,
        ),
      accept: (input: Types.JoinLinkAcceptInput, requestOptions?: RequestOptions) =>
        request<Types.JoinLinkAcceptOutput>(
          {
            method: "POST",
            path: `/join-links/${encodeURIComponent(input.token)}/accept`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "organization-invite-link": {
      create: (input: Types.OrganizationInviteLinkCreateInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationInviteLinkCreateOutput>(
          {
            method: "POST",
            path: `/organization-invite-links`,
            body: { spaceIds: input["spaceIds"], expiresIn: input["expiresIn"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403],
            empty: false,
          },
          requestOptions,
        ),
      list: (requestOptions?: RequestOptions) =>
        request<Types.OrganizationInviteLinkListOutput>(
          {
            method: "GET",
            path: `/organization-invite-links`,
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      revoke: (input: Types.OrganizationInviteLinkRevokeInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationInviteLinkRevokeOutput>(
          {
            method: "DELETE",
            path: `/organization-invite-links/${encodeURIComponent(input.id)}`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    "organization-join-link": {
      preview: (input: Types.OrganizationJoinLinkPreviewInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationJoinLinkPreviewOutput>(
          {
            method: "GET",
            path: `/organization-join-links/${encodeURIComponent(input.token)}/preview`,
            successStatus: 200,
            declaredStatuses: [],
            empty: false,
          },
          requestOptions,
        ),
      accept: (input: Types.OrganizationJoinLinkAcceptInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationJoinLinkAcceptOutput>(
          {
            method: "POST",
            path: `/organization-join-links/${encodeURIComponent(input.token)}/accept`,
            successStatus: 200,
            declaredStatuses: [401, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "environment-template": {
      list: (input: Types.EnvironmentTemplateListInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateListOutput>(
          {
            method: "GET",
            path: `/environment-templates`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.EnvironmentTemplateGetInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateGetOutput>(
          {
            method: "GET",
            path: `/environment-templates/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.EnvironmentTemplateCreateInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateCreateOutput>(
          {
            method: "POST",
            path: `/environment-templates`,
            body: {
              name: input["name"],
              description: input["description"],
              provider: input["provider"],
              config: input["config"],
              sessionsPerEnvironment: input["sessionsPerEnvironment"],
              networking: input["networking"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.EnvironmentTemplateUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateUpdateOutput>(
          {
            method: "PATCH",
            path: `/environment-templates/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              description: input["description"],
              config: input["config"],
              sessionsPerEnvironment: input["sessionsPerEnvironment"],
              networking: input["networking"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.EnvironmentTemplateArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateArchiveOutput>(
          {
            method: "DELETE",
            path: `/environment-templates/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      retryBuild: (input: Types.EnvironmentTemplateRetryBuildInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateRetryBuildOutput>(
          {
            method: "POST",
            path: `/environment-templates/${encodeURIComponent(input.id)}/retryBuild`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      affectedSpaces: (input: Types.EnvironmentTemplateAffectedSpacesInput, requestOptions?: RequestOptions) =>
        request<Types.EnvironmentTemplateAffectedSpacesOutput>(
          {
            method: "POST",
            path: `/environment-templates/${encodeURIComponent(input.id)}/affectedSpaces`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    environmentProvider: {
      list: (requestOptions?: RequestOptions) =>
        request<Types.EnvironmentProviderListOutput>(
          {
            method: "GET",
            path: `/environment-providers`,
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      brains: (requestOptions?: RequestOptions) =>
        request<Types.EnvironmentProviderBrainsOutput>(
          { method: "GET", path: `/brain-providers`, successStatus: 200, declaredStatuses: [401, 403], empty: false },
          requestOptions,
        ),
    },
    "space-settings": {
      get: (input: Types.SpaceSettingsGetInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceSettingsGetOutput>(
          {
            method: "GET",
            path: `/space-settings/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.SpaceSettingsUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.SpaceSettingsUpdateOutput>(
          {
            method: "PATCH",
            path: `/space-settings/${encodeURIComponent(input.id)}`,
            body: { settings: input["settings"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "organization-settings": {
      get: (input: Types.OrganizationSettingsGetInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationSettingsGetOutput>(
          {
            method: "GET",
            path: `/organization-settings/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.OrganizationSettingsUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.OrganizationSettingsUpdateOutput>(
          {
            method: "PATCH",
            path: `/organization-settings/${encodeURIComponent(input.id)}`,
            body: { settings: input["settings"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    memory: {
      list: (input?: Types.MemoryListInput, requestOptions?: RequestOptions) =>
        request<Types.MemoryListOutput>(
          {
            method: "GET",
            path: `/memory`,
            query: { spaceId: input?.["spaceId"], prefix: input?.["prefix"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      read: (input: Types.MemoryReadInput, requestOptions?: RequestOptions) =>
        request<Types.MemoryReadOutput>(
          {
            method: "GET",
            path: `/memory/file`,
            query: { spaceId: input["spaceId"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      write: (input: Types.MemoryWriteInput, requestOptions?: RequestOptions) =>
        request<Types.MemoryWriteOutput>(
          {
            method: "PUT",
            path: `/memory/file`,
            body: { spaceId: input["spaceId"], path: input["path"], content: input["content"], mode: input["mode"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: true,
          },
          requestOptions,
        ),
      edit: (input: Types.MemoryEditInput, requestOptions?: RequestOptions) =>
        request<Types.MemoryEditOutput>(
          {
            method: "PATCH",
            path: `/memory/file`,
            body: {
              spaceId: input["spaceId"],
              path: input["path"],
              oldString: input["oldString"],
              newString: input["newString"],
              replaceAll: input["replaceAll"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: Types.MemoryDeleteInput, requestOptions?: RequestOptions) =>
        request<Types.MemoryDeleteOutput>(
          {
            method: "DELETE",
            path: `/memory/file`,
            query: { spaceId: input["spaceId"], path: input["path"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
    },
    drive: {
      startUpload: (input: Types.DriveStartUploadInput, requestOptions?: RequestOptions) =>
        request<Types.DriveStartUploadOutput>(
          {
            method: "POST",
            path: `/drive/uploads`,
            body: { spaceId: input["spaceId"], path: input["path"], size: input["size"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      download: (input: Types.DriveDownloadInput, requestOptions?: RequestOptions) =>
        request<Types.DriveDownloadOutput>(
          {
            method: "GET",
            path: `/drive/file`,
            query: { spaceId: input["spaceId"], path: input["path"], disposition: input["disposition"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    icon: {
      upload: (input: Types.IconUploadInput, requestOptions?: RequestOptions) =>
        request<Types.IconUploadOutput>(
          {
            method: "POST",
            path: `/icons`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 503],
            empty: false,
            binaryBody: true,
          },
          requestOptions,
        ),
    },
    files: {
      list: (input: Types.FilesListInput, requestOptions?: RequestOptions) =>
        request<Types.FilesListOutput>(
          {
            method: "GET",
            path: `/files`,
            query: {
              source: input["source"],
              spaceId: input["spaceId"],
              folder: input["folder"],
              cursor: input["cursor"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      read: (input: Types.FilesReadInput, requestOptions?: RequestOptions) =>
        request<Types.FilesReadOutput>(
          {
            method: "GET",
            path: `/files/content`,
            query: { source: input["source"], spaceId: input["spaceId"], path: input["path"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: false,
          },
          requestOptions,
        ),
      delete: (input: Types.FilesDeleteInput, requestOptions?: RequestOptions) =>
        request<Types.FilesDeleteOutput>(
          {
            method: "DELETE",
            path: `/files`,
            query: { source: input["source"], spaceId: input["spaceId"], path: input["path"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
    agent: {
      list: (input: Types.AgentListInput, requestOptions?: RequestOptions) =>
        request<Types.AgentListOutput>(
          {
            method: "GET",
            path: `/agents`,
            query: {
              spaceId: input["spaceId"],
              isSubagent: input["isSubagent"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.AgentGetInput, requestOptions?: RequestOptions) =>
        request<Types.AgentGetOutput>(
          {
            method: "GET",
            path: `/agents/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.AgentCreateInput, requestOptions?: RequestOptions) =>
        request<Types.AgentCreateOutput>(
          {
            method: "POST",
            path: `/agents`,
            body: {
              ownerSpaceId: input["ownerSpaceId"],
              name: input["name"],
              description: input["description"],
              isSubagent: input["isSubagent"],
              settings: input["settings"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.AgentUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.AgentUpdateOutput>(
          {
            method: "PATCH",
            path: `/agents/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              isSubagent: input["isSubagent"],
              settings: input["settings"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.AgentArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.AgentArchiveOutput>(
          {
            method: "DELETE",
            path: `/agents/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      transferOwnership: (input: Types.AgentTransferOwnershipInput, requestOptions?: RequestOptions) =>
        request<Types.AgentTransferOwnershipOutput>(
          {
            method: "POST",
            path: `/agents/${encodeURIComponent(input.id)}/transferOwnership`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    app: {
      list: (input: Types.AppListInput, requestOptions?: RequestOptions) =>
        request<Types.AppListOutput>(
          {
            method: "GET",
            path: `/apps`,
            query: {
              spaceId: input["spaceId"],
              connected: input["connected"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.AppGetInput, requestOptions?: RequestOptions) =>
        request<Types.AppGetOutput>(
          {
            method: "GET",
            path: `/apps/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.AppCreateInput, requestOptions?: RequestOptions) =>
        request<Types.AppCreateOutput>(
          {
            method: "POST",
            path: `/apps`,
            body: {
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              requiredCredentials: input["requiredCredentials"],
              environment: input["environment"],
              skills: input["skills"],
              mcps: input["mcps"],
              dependsOn: input["dependsOn"],
              webhooks: input["webhooks"],
              slug: input["slug"],
              ownerSpaceId: input["ownerSpaceId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.AppUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.AppUpdateOutput>(
          {
            method: "PATCH",
            path: `/apps/${encodeURIComponent(input.id)}`,
            body: {
              requiredCredentials: input["requiredCredentials"],
              environment: input["environment"],
              skills: input["skills"],
              mcps: input["mcps"],
              dependsOn: input["dependsOn"],
              webhooks: input["webhooks"],
              name: input["name"],
              description: input["description"],
              icon: input["icon"],
              expectedRevision: input["expectedRevision"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.AppArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.AppArchiveOutput>(
          {
            method: "DELETE",
            path: `/apps/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      transferOwnership: (input: Types.AppTransferOwnershipInput, requestOptions?: RequestOptions) =>
        request<Types.AppTransferOwnershipOutput>(
          {
            method: "POST",
            path: `/apps/${encodeURIComponent(input.id)}/transferOwnership`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-skills": {
      get: (input: Types.AppSkillsGetInput, requestOptions?: RequestOptions) =>
        request<Types.AppSkillsGetOutput>(
          {
            method: "GET",
            path: `/apps/${encodeURIComponent(input.idOrSlug)}/skills`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-profile": {
      list: (input: Types.AppProfileListInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileListOutput>(
          {
            method: "GET",
            path: `/app-profiles`,
            query: {
              appId: input["appId"],
              spaceId: input["spaceId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.AppProfileGetInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileGetOutput>(
          {
            method: "GET",
            path: `/app-profiles/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.AppProfileCreateInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileCreateOutput>(
          {
            method: "POST",
            path: `/app-profiles`,
            body: {
              appId: input["appId"],
              name: input["name"],
              slug: input["slug"],
              kind: input["kind"],
              allSpaces: input["allSpaces"],
              spaceIds: input["spaceIds"],
              links: input["links"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.AppProfileUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileUpdateOutput>(
          {
            method: "PATCH",
            path: `/app-profiles/${encodeURIComponent(input.id)}`,
            body: { name: input["name"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      access: (input: Types.AppProfileAccessInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileAccessOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/access`,
            body: { add: input["add"], remove: input["remove"], allSpaces: input["allSpaces"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      link: (input: Types.AppProfileLinkInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfileLinkOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/link`,
            body: { appId: input["appId"], profileId: input["profileId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      promote: (input: Types.AppProfilePromoteInput, requestOptions?: RequestOptions) =>
        request<Types.AppProfilePromoteOutput>(
          {
            method: "POST",
            path: `/app-profiles/${encodeURIComponent(input.id)}/promote`,
            body: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-profile-reach": {
      "app-profile": {
        delete: (input: Types.AppProfileReachAppProfileDeleteInput, requestOptions?: RequestOptions) =>
          request<Types.AppProfileReachAppProfileDeleteOutput>(
            {
              method: "DELETE",
              path: `/app-profiles/${encodeURIComponent(input.id)}`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      session: {
        profiles: (input: Types.AppProfileReachSessionProfilesInput, requestOptions?: RequestOptions) =>
          request<Types.AppProfileReachSessionProfilesOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/profiles`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      space: {
        profiles: (input: Types.AppProfileReachSpaceProfilesInput, requestOptions?: RequestOptions) =>
          request<Types.AppProfileReachSpaceProfilesOutput>(
            {
              method: "GET",
              path: `/spaces/${encodeURIComponent(input.id)}/profiles`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      app: {
        "request-connect": (input: Types.AppProfileReachAppRequestConnectInput, requestOptions?: RequestOptions) =>
          request<Types.AppProfileReachAppRequestConnectOutput>(
            {
              method: "GET",
              path: `/apps/${encodeURIComponent(input.app)}/request-connect`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "app-registry": {
      list: (input: Types.AppRegistryListInput, requestOptions?: RequestOptions) =>
        request<Types.AppRegistryListOutput>(
          {
            method: "GET",
            path: `/app-registry`,
            query: {
              search: input["search"],
              category: input["category"],
              slugs: input["slugs"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.AppRegistryGetInput, requestOptions?: RequestOptions) =>
        request<Types.AppRegistryGetOutput>(
          {
            method: "GET",
            path: `/app-registry/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "app-tools": {
      get: (input: Types.AppToolsGetInput, requestOptions?: RequestOptions) =>
        request<Types.AppToolsGetOutput>(
          {
            method: "GET",
            path: `/app-registry/${encodeURIComponent(input.idOrSlug)}/tools`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "mcp-inspect": {
      mcp: {
        inspect: (input: Types.McpInspectMcpInspectInput, requestOptions?: RequestOptions) =>
          request<Types.McpInspectMcpInspectOutput>(
            {
              method: "POST",
              path: `/mcp/inspect`,
              body: { url: input["url"] },
              successStatus: 200,
              declaredStatuses: [401, 403],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "agent-membership": {
      list: (input: Types.AgentMembershipListInput, requestOptions?: RequestOptions) =>
        request<Types.AgentMembershipListOutput>(
          {
            method: "GET",
            path: `/agent-memberships`,
            query: {
              spaceId: input["spaceId"],
              agentId: input["agentId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.AgentMembershipCreateInput, requestOptions?: RequestOptions) =>
        request<Types.AgentMembershipCreateOutput>(
          {
            method: "POST",
            path: `/agent-memberships`,
            body: { spaceId: input["spaceId"], agentId: input["agentId"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.AgentMembershipArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.AgentMembershipArchiveOutput>(
          {
            method: "DELETE",
            path: `/agent-memberships/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    session: {
      list: (input: Types.SessionListInput, requestOptions?: RequestOptions) =>
        request<Types.SessionListOutput>(
          {
            method: "GET",
            path: `/sessions`,
            query: {
              spaceId: input["spaceId"],
              createdBy: input["createdBy"],
              agentId: input["agentId"],
              origin: input["origin"],
              status: input["status"],
              search: input["search"],
              archived: input["archived"],
              orderBy: input["orderBy"],
              from: input["from"],
              to: input["to"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.SessionGetInput, requestOptions?: RequestOptions) =>
        request<Types.SessionGetOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.SessionCreateInput, requestOptions?: RequestOptions) =>
        request<Types.SessionCreateOutput>(
          {
            method: "POST",
            path: `/sessions`,
            body: {
              id: input["id"],
              spaceId: input["spaceId"],
              message: input["message"],
              agentId: input["agentId"],
              defaultModels: input["defaultModels"],
              model: input["model"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.SessionArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.SessionArchiveOutput>(
          {
            method: "DELETE",
            path: `/sessions/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    chat: {
      access: (input: Types.ChatAccessInput, requestOptions?: RequestOptions) =>
        request<Types.ChatAccessOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/chat`,
            query: { unreachable: input["unreachable"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      messages: (input: Types.ChatMessagesInput, requestOptions?: RequestOptions) =>
        request<Types.ChatMessagesOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/messages`,
            query: { limit: input["limit"], cursor: input["cursor"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 413, 503],
            empty: false,
          },
          requestOptions,
        ),
      retry: (input: Types.ChatRetryInput, requestOptions?: RequestOptions) =>
        request<Types.ChatRetryOutput>(
          {
            method: "POST",
            path: `/sessions/${encodeURIComponent(input.id)}/chat/retry`,
            body: { message: input["message"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
      prepare: (input: Types.ChatPrepareInput, requestOptions?: RequestOptions) =>
        request<Types.ChatPrepareOutput>(
          {
            method: "POST",
            path: `/spaces/${encodeURIComponent(input.id)}/chat/prepare`,
            successStatus: 204,
            declaredStatuses: [401, 403, 404],
            empty: true,
          },
          requestOptions,
        ),
      models: (input: Types.ChatModelsInput, requestOptions?: RequestOptions) =>
        request<Types.ChatModelsOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/models`,
            query: { spaceId: input["spaceId"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    task: {
      list: (input: Types.TaskListInput, requestOptions?: RequestOptions) =>
        request<Types.TaskListOutput>(
          {
            method: "GET",
            path: `/tasks`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              includeDone: input["includeDone"],
              priority: input["priority"],
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              search: input["search"],
              label: input["label"],
              humanReview: input["humanReview"],
              linkedTo: input["linkedTo"],
              parentId: input["parentId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.TaskGetInput, requestOptions?: RequestOptions) =>
        request<Types.TaskGetOutput>(
          {
            method: "GET",
            path: `/tasks/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.TaskCreateInput, requestOptions?: RequestOptions) =>
        request<Types.TaskCreateOutput>(
          {
            method: "POST",
            path: `/tasks`,
            body: {
              spaceId: input["spaceId"],
              title: input["title"],
              description: input["description"],
              status: input["status"],
              priority: input["priority"],
              labels: input["labels"],
              links: input["links"],
              dueAt: input["dueAt"],
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              parentId: input["parentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.TaskUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.TaskUpdateOutput>(
          {
            method: "PATCH",
            path: `/tasks/${encodeURIComponent(input.id)}`,
            body: {
              title: input["title"],
              description: input["description"],
              status: input["status"],
              priority: input["priority"],
              labels: input["labels"],
              dueAt: input["dueAt"],
              addLinks: input["addLinks"],
              removeLinks: input["removeLinks"],
              parentId: input["parentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.TaskArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.TaskArchiveOutput>(
          {
            method: "DELETE",
            path: `/tasks/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      assign: (input: Types.TaskAssignInput, requestOptions?: RequestOptions) =>
        request<Types.TaskAssignOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/assign`,
            body: {
              agentId: input["agentId"],
              ownerId: input["ownerId"],
              spaceId: input["spaceId"],
              note: input["note"],
              start: input["start"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      start: (input: Types.TaskStartInput, requestOptions?: RequestOptions) =>
        request<Types.TaskStartOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/start`,
            body: { mode: input["mode"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      review: (input: Types.TaskReviewInput, requestOptions?: RequestOptions) =>
        request<Types.TaskReviewOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/review`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      finish: (input: Types.TaskFinishInput, requestOptions?: RequestOptions) =>
        request<Types.TaskFinishOutput>(
          {
            method: "POST",
            path: `/tasks/${encodeURIComponent(input.id)}/finish`,
            body: { note: input["note"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "task-comment": {
      create: (input: Types.TaskCommentCreateInput, requestOptions?: RequestOptions) =>
        request<Types.TaskCommentCreateOutput>(
          {
            method: "POST",
            path: `/task-comments`,
            body: { taskId: input["taskId"], body: input["body"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.TaskCommentUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.TaskCommentUpdateOutput>(
          {
            method: "PATCH",
            path: `/task-comments/${encodeURIComponent(input.id)}`,
            body: { body: input["body"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.TaskCommentArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.TaskCommentArchiveOutput>(
          {
            method: "DELETE",
            path: `/task-comments/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "template-catalog": {
      list: (requestOptions?: RequestOptions) =>
        request<Types.TemplateCatalogListOutput>(
          { method: "GET", path: `/template-catalog`, successStatus: 200, declaredStatuses: [409], empty: false },
          requestOptions,
        ),
      get: (input: Types.TemplateCatalogGetInput, requestOptions?: RequestOptions) =>
        request<Types.TemplateCatalogGetOutput>(
          {
            method: "GET",
            path: `/template-catalog/${encodeURIComponent(input.slug)}`,
            successStatus: 200,
            declaredStatuses: [404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "template-install": {
      preview: (input: Types.TemplateInstallPreviewInput, requestOptions?: RequestOptions) =>
        request<Types.TemplateInstallPreviewOutput>(
          {
            method: "POST",
            path: `/template-install/preview`,
            body: {
              slug: input["slug"],
              destination: input["destination"],
              agents: input["agents"],
              names: input["names"],
              bindings: input["bindings"],
              chatOnly: input["chatOnly"],
              start: input["start"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: Types.TemplateInstallApplyInput, requestOptions?: RequestOptions) =>
        request<Types.TemplateInstallApplyOutput>(
          {
            method: "POST",
            path: `/template-install/apply`,
            body: {
              slug: input["slug"],
              destination: input["destination"],
              agents: input["agents"],
              names: input["names"],
              bindings: input["bindings"],
              chatOnly: input["chatOnly"],
              start: input["start"],
              digest: input["digest"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "task-activity": {
      list: (input: Types.TaskActivityListInput, requestOptions?: RequestOptions) =>
        request<Types.TaskActivityListOutput>(
          {
            method: "GET",
            path: `/task-activities`,
            query: { taskId: input["taskId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    link: {
      session: {
        links: (input: Types.LinkSessionLinksInput, requestOptions?: RequestOptions) =>
          request<Types.LinkSessionLinksOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/links`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        usage: (input: Types.LinkSessionUsageInput, requestOptions?: RequestOptions) =>
          request<Types.LinkSessionUsageOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/usage`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
        pullRequests: (input: Types.LinkSessionPullRequestsInput, requestOptions?: RequestOptions) =>
          request<Types.LinkSessionPullRequestsOutput>(
            {
              method: "GET",
              path: `/sessions/${encodeURIComponent(input.id)}/pull-requests`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      task: {
        pullRequests: (input: Types.LinkTaskPullRequestsInput, requestOptions?: RequestOptions) =>
          request<Types.LinkTaskPullRequestsOutput>(
            {
              method: "GET",
              path: `/tasks/${encodeURIComponent(input.id)}/pull-requests`,
              successStatus: 200,
              declaredStatuses: [401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    label: {
      list: (input: Types.LabelListInput, requestOptions?: RequestOptions) =>
        request<Types.LabelListOutput>(
          {
            method: "GET",
            path: `/labels`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.LabelCreateInput, requestOptions?: RequestOptions) =>
        request<Types.LabelCreateOutput>(
          {
            method: "POST",
            path: `/labels`,
            body: { spaceId: input["spaceId"], name: input["name"], color: input["color"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.LabelUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.LabelUpdateOutput>(
          {
            method: "PATCH",
            path: `/labels/${encodeURIComponent(input.id)}`,
            body: { name: input["name"], color: input["color"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.LabelArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.LabelArchiveOutput>(
          {
            method: "DELETE",
            path: `/labels/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    view: {
      list: (input: Types.ViewListInput, requestOptions?: RequestOptions) =>
        request<Types.ViewListOutput>(
          {
            method: "GET",
            path: `/views`,
            query: { type: input["type"], spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.ViewCreateInput, requestOptions?: RequestOptions) =>
        request<Types.ViewCreateOutput>(
          {
            method: "POST",
            path: `/views`,
            body: {
              type: input["type"],
              spaceId: input["spaceId"],
              name: input["name"],
              shared: input["shared"],
              filters: input["filters"],
              display: input["display"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.ViewUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.ViewUpdateOutput>(
          {
            method: "PATCH",
            path: `/views/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              shared: input["shared"],
              filters: input["filters"],
              display: input["display"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.ViewArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.ViewArchiveOutput>(
          {
            method: "DELETE",
            path: `/views/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    schedule: {
      list: (input: Types.ScheduleListInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleListOutput>(
          {
            method: "GET",
            path: `/schedules`,
            query: {
              spaceId: input["spaceId"],
              status: input["status"],
              search: input["search"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.ScheduleGetInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleGetOutput>(
          {
            method: "GET",
            path: `/schedules/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.ScheduleCreateInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleCreateOutput>(
          {
            method: "POST",
            path: `/schedules`,
            body: {
              spaceId: input["spaceId"],
              name: input["name"],
              slug: input["slug"],
              message: input["message"],
              when: input["when"],
              target: input["target"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.ScheduleUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleUpdateOutput>(
          {
            method: "PATCH",
            path: `/schedules/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              message: input["message"],
              when: input["when"],
              target: input["target"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.ScheduleArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleArchiveOutput>(
          {
            method: "DELETE",
            path: `/schedules/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      pause: (input: Types.SchedulePauseInput, requestOptions?: RequestOptions) =>
        request<Types.SchedulePauseOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/pause`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      resume: (input: Types.ScheduleResumeInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleResumeOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/resume`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      run: (input: Types.ScheduleRunInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleRunOutput>(
          {
            method: "POST",
            path: `/schedules/${encodeURIComponent(input.id)}/run`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "schedule-run": {
      list: (input: Types.ScheduleRunListInput, requestOptions?: RequestOptions) =>
        request<Types.ScheduleRunListOutput>(
          {
            method: "GET",
            path: `/schedule-runs`,
            query: {
              scheduleId: input["scheduleId"],
              status: input["status"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    webhook: {
      list: (input: Types.WebhookListInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookListOutput>(
          {
            method: "GET",
            path: `/webhooks`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.WebhookGetInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookGetOutput>(
          {
            method: "GET",
            path: `/webhooks/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.WebhookCreateInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookCreateOutput>(
          {
            method: "POST",
            path: `/webhooks`,
            body: {
              spaceId: input["spaceId"],
              source: input["source"],
              slug: input["slug"],
              agentId: input["agentId"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.WebhookUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookUpdateOutput>(
          {
            method: "PATCH",
            path: `/webhooks/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              message: input["message"],
              parser: input["parser"],
              agentId: input["agentId"],
              fallbackUserId: input["fallbackUserId"],
              mode: input["mode"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.WebhookArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookArchiveOutput>(
          {
            method: "DELETE",
            path: `/webhooks/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      rotateUrl: (input: Types.WebhookRotateUrlInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookRotateUrlOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/rotateUrl`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      setSigningSecret: (input: Types.WebhookSetSigningSecretInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookSetSigningSecretOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/setSigningSecret`,
            body: { secret: input["secret"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      revealSigningSecret: (input: Types.WebhookRevealSigningSecretInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookRevealSigningSecretOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/revealSigningSecret`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      test: (input: Types.WebhookTestInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookTestOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/test`,
            body: { parser: input["parser"], requestIds: input["requestIds"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      replay: (input: Types.WebhookReplayInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookReplayOutput>(
          {
            method: "POST",
            path: `/webhooks/${encodeURIComponent(input.id)}/replay`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "webhook-request": {
      list: (input: Types.WebhookRequestListInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookRequestListOutput>(
          {
            method: "GET",
            path: `/webhook-requests`,
            query: {
              webhookId: input["webhookId"],
              outcome: input["outcome"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.WebhookRequestGetInput, requestOptions?: RequestOptions) =>
        request<Types.WebhookRequestGetOutput>(
          {
            method: "POST",
            path: `/webhook-requests/${encodeURIComponent(input.id)}/get`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    artifact: {
      list: (input: Types.ArtifactListInput, requestOptions?: RequestOptions) =>
        request<Types.ArtifactListOutput>(
          {
            method: "GET",
            path: `/artifacts`,
            query: { spaceId: input["spaceId"], page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.ArtifactGetInput, requestOptions?: RequestOptions) =>
        request<Types.ArtifactGetOutput>(
          {
            method: "GET",
            path: `/artifacts/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.ArtifactUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.ArtifactUpdateOutput>(
          {
            method: "PATCH",
            path: `/artifacts/${encodeURIComponent(input.id)}`,
            body: { title: input["title"], name: input["name"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.ArtifactArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.ArtifactArchiveOutput>(
          {
            method: "DELETE",
            path: `/artifacts/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    credential: {
      list: (input: Types.CredentialListInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialListOutput>(
          {
            method: "GET",
            path: `/credentials`,
            query: {
              owner: input["owner"],
              spaceId: input["spaceId"],
              type: input["type"],
              search: input["search"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.CredentialGetInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialGetOutput>(
          {
            method: "GET",
            path: `/credentials/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.CredentialCreateInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialCreateOutput>(
          {
            method: "POST",
            path: `/credentials`,
            body: input["payload"],
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.CredentialUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialUpdateOutput>(
          {
            method: "PATCH",
            path: `/credentials/${encodeURIComponent(input.id)}`,
            body: { name: input["name"], hosts: input["hosts"], delivery: input["delivery"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      rotate: (input: Types.CredentialRotateInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialRotateOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/rotate`,
            body: { value: input["value"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      move: (input: Types.CredentialMoveInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialMoveOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/move`,
            body: { owner: input["owner"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      copy: (input: Types.CredentialCopyInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialCopyOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/copy`,
            body: { owner: input["owner"] },
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: Types.CredentialRemoveInput, requestOptions?: RequestOptions) =>
        request<Types.CredentialRemoveOutput>(
          {
            method: "POST",
            path: `/credentials/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "credential-connect": {
      credential: {
        connect: (input: Types.CredentialConnectCredentialConnectInput, requestOptions?: RequestOptions) =>
          request<Types.CredentialConnectCredentialConnectOutput>(
            {
              method: "POST",
              path: `/credentials/connect`,
              body: {
                profileId: input["profileId"],
                item: input["item"],
                reconnect: input["reconnect"],
                returnTo: input["returnTo"],
              },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    "oauth-session": {
      get: (input: Types.OauthSessionGetInput, requestOptions?: RequestOptions) =>
        request<Types.OauthSessionGetOutput>(
          {
            method: "GET",
            path: `/oauth-sessions/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    "oauth-app": {
      list: (input: Types.OauthAppListInput, requestOptions?: RequestOptions) =>
        request<Types.OauthAppListOutput>(
          {
            method: "GET",
            path: `/oauth-apps`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      get: (input: Types.OauthAppGetInput, requestOptions?: RequestOptions) =>
        request<Types.OauthAppGetOutput>(
          {
            method: "GET",
            path: `/oauth-apps/${encodeURIComponent(input.idOrSlug)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.OauthAppCreateInput, requestOptions?: RequestOptions) =>
        request<Types.OauthAppCreateOutput>(
          {
            method: "POST",
            path: `/oauth-apps`,
            body: {
              name: input["name"],
              clientId: input["clientId"],
              clientSecret: input["clientSecret"],
              scopes: input["scopes"],
              discovery: input["discovery"],
              authorizationEndpoint: input["authorizationEndpoint"],
              tokenEndpoint: input["tokenEndpoint"],
              tokenEndpointAuth: input["tokenEndpointAuth"],
              resource: input["resource"],
              authorizeParams: input["authorizeParams"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.OauthAppUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.OauthAppUpdateOutput>(
          {
            method: "PATCH",
            path: `/oauth-apps/${encodeURIComponent(input.id)}`,
            body: {
              name: input["name"],
              clientId: input["clientId"],
              clientSecret: input["clientSecret"],
              scopes: input["scopes"],
              discovery: input["discovery"],
              authorizationEndpoint: input["authorizationEndpoint"],
              tokenEndpoint: input["tokenEndpoint"],
              tokenEndpointAuth: input["tokenEndpointAuth"],
              resource: input["resource"],
              authorizeParams: input["authorizeParams"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      archive: (input: Types.OauthAppArchiveInput, requestOptions?: RequestOptions) =>
        request<Types.OauthAppArchiveOutput>(
          {
            method: "DELETE",
            path: `/oauth-apps/${encodeURIComponent(input.id)}`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "ren-inference": {
      signIn: {
        start: (input: Types.RenInferenceSignInStartInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceSignInStartOutput>(
            {
              method: "POST",
              path: `/ren-inference/sign-in`,
              body: { provider: input["provider"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        complete: (input: Types.RenInferenceSignInCompleteInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceSignInCompleteOutput>(
            {
              method: "POST",
              path: `/ren-inference/sign-in/${encodeURIComponent(input.id)}`,
              body: { provider: input["provider"], code: input["code"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      connection: {
        list: (requestOptions?: RequestOptions) =>
          request<Types.RenInferenceConnectionListOutput>(
            {
              method: "GET",
              path: `/ren-inference/connections`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        rename: (input: Types.RenInferenceConnectionRenameInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceConnectionRenameOutput>(
            {
              method: "PATCH",
              path: `/ren-inference/connections/${encodeURIComponent(input.id)}`,
              body: { label: input["label"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        remove: (input: Types.RenInferenceConnectionRemoveInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceConnectionRemoveOutput>(
            {
              method: "DELETE",
              path: `/ren-inference/connections/${encodeURIComponent(input.id)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      key: {
        list: (requestOptions?: RequestOptions) =>
          request<Types.RenInferenceKeyListOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        usage: (input: Types.RenInferenceKeyUsageInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceKeyUsageOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys/usage`,
              query: { period: input["period"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        create: (input: Types.RenInferenceKeyCreateInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceKeyCreateOutput>(
            {
              method: "POST",
              path: `/ren-inference/keys`,
              body: { name: input["name"], expiresIn: input["expiresIn"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        revoke: (input: Types.RenInferenceKeyRevokeInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceKeyRevokeOutput>(
            {
              method: "DELETE",
              path: `/ren-inference/keys/${encodeURIComponent(input.id)}`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
        secret: (input: Types.RenInferenceKeySecretInput, requestOptions?: RequestOptions) =>
          request<Types.RenInferenceKeySecretOutput>(
            {
              method: "GET",
              path: `/ren-inference/keys/${encodeURIComponent(input.id)}/secret`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      "harness-plan": (input: Types.RenInferenceHarnessPlanInput, requestOptions?: RequestOptions) =>
        request<Types.RenInferenceHarnessPlanOutput>(
          {
            method: "POST",
            path: `/ren-inference/harness-plans`,
            body: {
              harnessId: input["harnessId"],
              keyEnvVar: input["keyEnvVar"],
              withOptional: input["withOptional"],
              schemaVersions: input["schemaVersions"],
              supportedMutationKinds: input["supportedMutationKinds"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    provider: {
      list: (requestOptions?: RequestOptions) =>
        request<Types.ProviderListOutput>(
          {
            method: "GET",
            path: `/providers`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.ProviderUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.ProviderUpdateOutput>(
          {
            method: "PATCH",
            path: `/providers/${encodeURIComponent(input.id)}`,
            body: { enabled: input["enabled"], method: input["method"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      key: {
        save: (input: Types.ProviderKeySaveInput, requestOptions?: RequestOptions) =>
          request<Types.ProviderKeySaveOutput>(
            {
              method: "PUT",
              path: `/providers/${encodeURIComponent(input.id)}/key`,
              body: { fields: input["fields"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
        remove: (input: Types.ProviderKeyRemoveInput, requestOptions?: RequestOptions) =>
          request<Types.ProviderKeyRemoveOutput>(
            {
              method: "DELETE",
              path: `/providers/${encodeURIComponent(input.id)}/key`,
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
      models: {
        list: (input: Types.ProviderModelsListInput, requestOptions?: RequestOptions) =>
          request<Types.ProviderModelsListOutput>(
            {
              method: "GET",
              path: `/providers/${encodeURIComponent(input.id)}/models`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        update: (input: Types.ProviderModelsUpdateInput, requestOptions?: RequestOptions) =>
          request<Types.ProviderModelsUpdateOutput>(
            {
              method: "PATCH",
              path: `/providers/${encodeURIComponent(input.id)}/models`,
              body: { models: input["models"] },
              successStatus: 204,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: true,
            },
            requestOptions,
          ),
      },
    },
    limits: {
      get: (input: Types.LimitsGetInput, requestOptions?: RequestOptions) =>
        request<Types.LimitsGetOutput>(
          {
            method: "GET",
            path: `/sessions/${encodeURIComponent(input.id)}/limits`,
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    billing: {
      get: (requestOptions?: RequestOptions) =>
        request<Types.BillingGetOutput>(
          {
            method: "GET",
            path: `/billing`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      plan: {
        list: (requestOptions?: RequestOptions) =>
          request<Types.BillingPlanListOutput>(
            {
              method: "GET",
              path: `/billing/plans`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      invoice: {
        list: (input: Types.BillingInvoiceListInput, requestOptions?: RequestOptions) =>
          request<Types.BillingInvoiceListOutput>(
            {
              method: "GET",
              path: `/billing/invoices`,
              query: { page: input["page"], perPage: input["perPage"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
        url: (input: Types.BillingInvoiceUrlInput, requestOptions?: RequestOptions) =>
          request<Types.BillingInvoiceUrlOutput>(
            {
              method: "GET",
              path: `/billing/invoices/${encodeURIComponent(input.id)}/url`,
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
      subscribe: (input: Types.BillingSubscribeInput, requestOptions?: RequestOptions) =>
        request<Types.BillingSubscribeOutput>(
          {
            method: "POST",
            path: `/billing/subscribe`,
            body: { plan: input["plan"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      "change-plan": (input: Types.BillingChangePlanInput, requestOptions?: RequestOptions) =>
        request<Types.BillingChangePlanOutput>(
          {
            method: "POST",
            path: `/billing/change-plan`,
            body: { plan: input["plan"] },
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      cancel: (requestOptions?: RequestOptions) =>
        request<Types.BillingCancelOutput>(
          {
            method: "POST",
            path: `/billing/cancel`,
            successStatus: 204,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: true,
          },
          requestOptions,
        ),
      portal: (requestOptions?: RequestOptions) =>
        request<Types.BillingPortalOutput>(
          {
            method: "POST",
            path: `/billing/portal`,
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
    },
    onboarding: {
      get: (requestOptions?: RequestOptions) =>
        request<Types.OnboardingGetOutput>(
          { method: "GET", path: `/onboarding`, successStatus: 200, declaredStatuses: [401, 403], empty: false },
          requestOptions,
        ),
      complete: (input: Types.OnboardingCompleteInput, requestOptions?: RequestOptions) =>
        request<Types.OnboardingCompleteOutput>(
          {
            method: "POST",
            path: `/onboarding/complete`,
            body: { step: input["step"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      dismiss: (input: Types.OnboardingDismissInput, requestOptions?: RequestOptions) =>
        request<Types.OnboardingDismissOutput>(
          {
            method: "POST",
            path: `/onboarding/dismiss`,
            body: { checklist: input["checklist"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-install": {
      list: (input: Types.ChannelInstallListInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelInstallListOutput>(
          {
            method: "GET",
            path: `/channel-installs`,
            query: { page: input["page"], pageSize: input["pageSize"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      update: (input: Types.ChannelInstallUpdateInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelInstallUpdateOutput>(
          {
            method: "PATCH",
            path: `/channel-installs/${encodeURIComponent(input.id)}`,
            body: { defaultSpaceId: input["defaultSpaceId"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: Types.ChannelInstallRemoveInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelInstallRemoveOutput>(
          {
            method: "POST",
            path: `/channel-installs/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-mapping": {
      list: (input: Types.ChannelMappingListInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelMappingListOutput>(
          {
            method: "GET",
            path: `/channel-mappings`,
            query: {
              installId: input["installId"],
              spaceId: input["spaceId"],
              page: input["page"],
              pageSize: input["pageSize"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      create: (input: Types.ChannelMappingCreateInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelMappingCreateOutput>(
          {
            method: "POST",
            path: `/channel-mappings`,
            body: {
              installId: input["installId"],
              place: input["place"],
              spaceId: input["spaceId"],
              agentId: input["agentId"],
              fallback: input["fallback"],
              fallbackUserId: input["fallbackUserId"],
              triggers: input["triggers"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409, 503],
            empty: false,
          },
          requestOptions,
        ),
      remove: (input: Types.ChannelMappingRemoveInput, requestOptions?: RequestOptions) =>
        request<Types.ChannelMappingRemoveOutput>(
          {
            method: "POST",
            path: `/channel-mappings/${encodeURIComponent(input.id)}/remove`,
            body: {},
            successStatus: 200,
            declaredStatuses: [401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    "channel-connect": {
      "channel-provider": {
        list: (requestOptions?: RequestOptions) =>
          request<Types.ChannelConnectChannelProviderListOutput>(
            {
              method: "GET",
              path: `/channel-providers`,
              successStatus: 200,
              declaredStatuses: [401, 403],
              empty: false,
            },
            requestOptions,
          ),
      },
      "channel-install": {
        start: (input: Types.ChannelConnectChannelInstallStartInput, requestOptions?: RequestOptions) =>
          request<Types.ChannelConnectChannelInstallStartOutput>(
            {
              method: "POST",
              path: `/channel-installs/start`,
              body: { provider: input["provider"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404, 409],
              empty: false,
            },
            requestOptions,
          ),
        "request-connect": (
          input: Types.ChannelConnectChannelInstallRequestConnectInput,
          requestOptions?: RequestOptions,
        ) =>
          request<Types.ChannelConnectChannelInstallRequestConnectOutput>(
            {
              method: "POST",
              path: `/channel-installs/request-connect`,
              body: { provider: input["provider"], agentId: input["agentId"], triggers: input["triggers"] },
              successStatus: 200,
              declaredStatuses: [400, 401, 403, 404],
              empty: false,
            },
            requestOptions,
          ),
      },
      "channel-place": {
        list: (input: Types.ChannelConnectChannelPlaceListInput, requestOptions?: RequestOptions) =>
          request<Types.ChannelConnectChannelPlaceListOutput>(
            {
              method: "GET",
              path: `/channel-places`,
              query: { installId: input["installId"], page: input["page"], pageSize: input["pageSize"] },
              successStatus: 200,
              declaredStatuses: [401, 403, 404, 503],
              empty: false,
            },
            requestOptions,
          ),
      },
    },
    repository: {
      list: (requestOptions?: RequestOptions) =>
        request<Types.RepositoryListOutput>(
          { method: "GET", path: `/repositories`, successStatus: 200, declaredStatuses: [401, 403, 503], empty: false },
          requestOptions,
        ),
    },
    "sign-in": {
      "sign-in-provider": {
        list: (requestOptions?: RequestOptions) =>
          request<Types.SignInSignInProviderListOutput>(
            { method: "GET", path: `/sign-in-providers`, successStatus: 200, declaredStatuses: [], empty: false },
            requestOptions,
          ),
      },
    },
    infra: {
      pull: (input?: Types.InfraPullInput, requestOptions?: RequestOptions) =>
        request<Types.InfraPullOutput>(
          {
            method: "POST",
            path: `/infra/pull`,
            body: { spec: input?.["spec"], bindings: input?.["bindings"], lock: input?.["lock"] },
            successStatus: 200,
            declaredStatuses: [400, 401, 403],
            empty: false,
          },
          requestOptions,
        ),
      plan: (input: Types.InfraPlanInput, requestOptions?: RequestOptions) =>
        request<Types.InfraPlanOutput>(
          {
            method: "POST",
            path: `/infra/plan`,
            body: { spec: input["spec"], bindings: input["bindings"], lock: input["lock"] },
            successStatus: 200,
            declaredStatuses: [401, 403],
            empty: false,
          },
          requestOptions,
        ),
      apply: (input: Types.InfraApplyInput, requestOptions?: RequestOptions) =>
        request<Types.InfraApplyOutput>(
          {
            method: "POST",
            path: `/infra/apply`,
            body: {
              spec: input["spec"],
              bindings: input["bindings"],
              lock: input["lock"],
              digest: input["digest"],
              force: input["force"],
            },
            successStatus: 200,
            declaredStatuses: [400, 401, 403, 404, 409],
            empty: false,
          },
          requestOptions,
        ),
    },
    insights: {
      query: (input: Types.InsightsQueryInput, requestOptions?: RequestOptions) =>
        request<Types.InsightsQueryOutput>(
          {
            method: "GET",
            path: `/insights`,
            query: {
              spaceId: input["spaceId"],
              from: input["from"],
              to: input["to"],
              timezone: input["timezone"],
              groupBy: input["groupBy"],
              userId: input["userId"],
              agent: input["agent"],
              model: input["model"],
              payer: input["payer"],
              kind: input["kind"],
              type: input["type"],
              orderBy: input["orderBy"],
              limit: input["limit"],
            },
            successStatus: 200,
            declaredStatuses: [401, 403, 404],
            empty: false,
          },
          requestOptions,
        ),
    },
    feedback: {
      report: (input: Types.FeedbackReportInput, requestOptions?: RequestOptions) =>
        request<Types.FeedbackReportOutput>(
          {
            method: "POST",
            path: `/feedback`,
            body: { message: input["message"] },
            successStatus: 204,
            declaredStatuses: [401, 403, 503],
            empty: true,
          },
          requestOptions,
        ),
    },
  }
}

function appendQuery(params: URLSearchParams, key: string, value: unknown): void {
  if (value === undefined) return
  if (value === null) {
    params.append(key, "null")
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) appendQuery(params, key, item)
    return
  }
  if (typeof value === "object") {
    for (const [child, item] of Object.entries(value)) appendQuery(params, `${key}[${child}]`, item)
    return
  }
  params.append(key, String(value))
}

async function json(response: Response): Promise<unknown> {
  if (!isContentType(response, "application/json") && !response.headers.get("content-type")?.includes("+json")) {
    try {
      await response.body?.cancel()
    } catch {}
    throw new ClientError("UnsupportedContentType", { detail: response.headers.get("content-type") })
  }
  let text: string
  try {
    text = await response.text()
  } catch (cause) {
    throw new ClientError("Transport", { cause })
  }
  if (text === "") throw new ClientError("MalformedResponse")
  try {
    return JSON.parse(text)
  } catch (cause) {
    throw new ClientError("MalformedResponse", { cause })
  }
}

type DeclaredErrorBody = {
  readonly _tag?: string
  readonly message?: string
  readonly data?: { readonly message?: string }
}

/** Throw declared error bodies as Errors. The body's fields stay on the error, so narrowing on `_tag` or `name` still works. */
function declared(body: DeclaredErrorBody) {
  const error = Object.assign(new Error(body.message ?? body.data?.message), body)
  if (body._tag) error.name = body._tag
  return error
}

function isContentType(response: Response, expected: string) {
  return response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() === expected
}
