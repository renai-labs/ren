export * as DeviceControl from "./device-control.js"

import type { PreviewDevice } from "@ren/schema/preview-device"

export const personKeepsMs = 60_000

export const agentKeepsMs = 20_000

const requestLastsMs = 60_000

export const inspectionLastsMs = 10 * 60_000

export interface Party {
  readonly id: PreviewDevice.PartyID
  readonly kind: "person" | "agent"
  readonly personID: string | undefined
  readonly name: string | null
}

interface Holder {
  readonly party: Party
  readonly acceptsFromTurn: number
  untilMs: number
}

interface Request {
  readonly party: Party
  readonly untilMs: number
}

const isSamePerson = (one: Party, other: Party) => Boolean(one.personID) && one.personID === other.personID

const keepsMs = (party: Party) => (party.kind === "agent" ? agentKeepsMs : personKeepsMs)

export const make = (onHandover: () => void) => {
  const inspecting = new Map<PreviewDevice.PartyID, number>()
  let turn = 0
  let holder: Holder | undefined
  let requests: ReadonlyArray<Request> = []
  let revision = 0

  const keepRequests = (isKept: (request: Request) => boolean) => {
    const kept = requests.filter(isKept)
    if (kept.length !== requests.length) revision += 1
    requests = kept
  }

  const isHolder = (party: Party) => holder?.party.id === party.id

  const handOver = (party: Party | undefined, nowMs: number, options: { readonly acceptsFromTurn?: number } = {}) => {
    turn += 1
    revision += 1
    requests = requests.filter((request) => request.party.id !== party?.id)
    holder = party && {
      party,
      acceptsFromTurn: options.acceptsFromTurn ?? turn,
      untilMs: nowMs + keepsMs(party),
    }
    onHandover()
  }

  const release = (party: Party, nowMs: number) => {
    if (isHolder(party)) handOver(requests.at(0)?.party, nowMs)
  }

  const request = (party: Party, nowMs: number) => {
    if (!holder) return handOver(party, nowMs)
    if (isHolder(party) || requests.some((each) => each.party.id === party.id)) return
    revision += 1
    requests = [...requests, { party, untilMs: nowMs + requestLastsMs }]
  }

  return {
    claim: (party: Party, input: { readonly turn: number; readonly isStart: boolean }, nowMs: number) => {
      if (holder && isHolder(party)) {
        if (input.turn < holder.acceptsFromTurn) return false
        holder.untilMs = nowMs + keepsMs(party)
        return true
      }
      if (holder || !input.isStart || input.turn !== turn) return false
      handOver(party, nowMs, { acceptsFromTurn: turn })
      return true
    },
    take: (party: Party, nowMs: number) => {
      if (isHolder(party)) return
      if (!holder || holder.party.kind === "agent" || isSamePerson(holder.party, party)) return handOver(party, nowMs)
      request(party, nowMs)
    },
    request,
    release,
    give: (party: Party, to: PreviewDevice.PartyID, nowMs: number) => {
      const found = requests.find((each) => each.party.id === to)
      if (found && isHolder(party)) handOver(found.party, nowMs)
    },
    decline: (party: Party, to: PreviewDevice.PartyID) => {
      if (isHolder(party)) keepRequests((each) => each.party.id !== to)
    },
    leave: (party: Party, nowMs: number) => {
      keepRequests((each) => each.party.id !== party.id)
      inspecting.delete(party.id)
      release(party, nowMs)
    },
    inspect: (party: Party, options: { readonly isOn: boolean }, nowMs: number) => {
      if (options.isOn) inspecting.set(party.id, nowMs + inspectionLastsMs)
      else inspecting.delete(party.id)
    },
    expire: (nowMs: number) => {
      for (const [id, untilMs] of inspecting) if (untilMs <= nowMs) inspecting.delete(id)
      keepRequests((each) => each.untilMs > nowMs)
      if (holder && holder.untilMs <= nowMs) release(holder.party, nowMs)
    },
    revision: () => revision,
    turn: () => turn,
    holder: () => holder?.party,
    isInspected: () => inspecting.size > 0,
    seenBy: (party: Party): PreviewDevice.Control => ({
      turn,
      holder: holder
        ? {
            kind: isHolder(party) ? "you" : holder.party.kind,
            name: holder.party.name,
            isSamePerson: isSamePerson(holder.party, party),
          }
        : null,
      requests: isHolder(party) ? requests.map((each) => ({ id: each.party.id, name: each.party.name })) : [],
      isRequested: requests.some((each) => each.party.id === party.id),
    }),
  }
}

export type Interface = ReturnType<typeof make>
