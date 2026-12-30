export * as Offers from "./offers.js"

import type { SessionHandChoice, SessionHandOffer } from "@ren/client"

export const keyOf = (hand: SessionHandChoice) => {
  if (hand.placement === "remote") return hand.machineTemplateId
  return hand.placement === "device" ? hand.deviceId : hand.placement
}

export const find = (offers: ReadonlyArray<SessionHandOffer>, hand: SessionHandChoice) =>
  offers.find((offer) => keyOf(offer.hand) === keyOf(hand))

export const selected = (offers: ReadonlyArray<SessionHandOffer>, hand: SessionHandChoice | undefined) =>
  (hand && find(offers, hand)) ?? offers.find((offer) => offer.isDefault)
