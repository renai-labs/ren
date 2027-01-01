export * as Offers from "./offers.js"

import type { SessionHandChoice, SessionHandOffer } from "@ren/client"

export const keyOf = (hand: SessionHandChoice) => {
  if (hand.placement === "remote") return hand.machineTemplateId
  return hand.placement === "device" ? hand.deviceId : hand.placement
}

export const find = (offers: ReadonlyArray<SessionHandOffer>, hand: SessionHandChoice) =>
  offers.find((offer) => keyOf(offer.hand) === keyOf(hand))

// oxlint-disable-next-line ren/no-comments -- What the menu shows and what a new chat gets. A pick that the space can no longer use gives nothing: the person chooses again, and the chat does not start on another device.
export const selected = (offers: ReadonlyArray<SessionHandOffer>, hand: SessionHandChoice | undefined) =>
  hand ? find(offers, hand) : offers.find((offer) => offer.isDefault)
