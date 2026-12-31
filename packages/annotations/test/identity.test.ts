import { expect, test } from "bun:test"
import { Identity } from "../src/identity.js"

test.each(["remove-blue-mug", "checkout", "cart.total", "CheckoutButton", "account-settings-navigation"])(
  "%s is a stable ID",
  (id) => {
    expect(Identity.isStable(id)).toBe(true)
  },
)

test.each([
  ":r1:",
  "«r3»",
  "_r_4_",
  "radix-dialog-title",
  "headlessui-menu-button",
  "cart-row-2",
  "b7f3a9c2-0d1e-4f5a-9b8c-7d6e5f4a3b2c",
  "item-9f86d081884c7d65",
  "V1StGXR8Z5jdHi6BmyT",
  "alex@acme.test",
])("%s is not a stable ID", (id) => {
  expect(Identity.isStable(id)).toBe(false)
})
