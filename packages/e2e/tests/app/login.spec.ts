import { expect, test } from "@playwright/test"
import { appOrigin, createUser, emailedCode, password, serverURL, uniqueEmail } from "../lib/servers.js"

test("signs in with a password and returns to the requested page", async ({ page, request }) => {
  const email = uniqueEmail("login")
  await createUser(request, { name: "Ada Lovelace", email })

  await page.goto("/")
  await expect(page).toHaveURL(/\/login\?redirect=%2F$/)
  await page.getByLabel("Email").fill(email)
  await page.getByRole("button", { name: "Continue", exact: true }).click()
  await expect(page.getByText(email)).toBeVisible()
  await page.getByLabel("Password", { exact: true }).fill("wrong password")
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page.getByRole("alert")).toHaveText(
    "That email and password don’t match. Try again or reset your password.",
  )
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page).toHaveURL(`${appOrigin}/`)
  await expect(page.getByRole("combobox", { name: /Switch organization/ })).toContainText("Ada Lovelace")

  await page.goto("/login")
  await expect(page).toHaveURL(`${appOrigin}/`)
})

test("signs in with an emailed code", async ({ page, request }) => {
  const email = uniqueEmail("code")
  await createUser(request, { name: "Grace Hopper", email })

  await page.goto("/login")
  await page.getByLabel("Email").fill(email)
  await page.getByRole("button", { name: "Email me a sign-in code" }).click()
  await expect(page.getByText("Enter the code sent to")).toBeVisible()
  const code = await emailedCode(request, email)
  await page.getByRole("textbox").first().click()
  await page.keyboard.type(code)
  await expect(page).toHaveURL(`${appOrigin}/`)
  await expect(page.getByRole("combobox", { name: /Switch organization/ })).toContainText("Grace Hopper")
})

test("an unverified account is sent to verify its email", async ({ page, request }) => {
  const email = uniqueEmail("unverified")
  await createUser(request, { name: "Alan Turing", email, verify: false })

  await page.goto("/login")
  await page.getByLabel("Email").fill(email)
  await page.getByRole("button", { name: "Continue", exact: true }).click()
  await page.getByLabel("Password", { exact: true }).fill(password)
  await page.getByRole("button", { name: "Sign in" }).click()
  await expect(page).toHaveURL(/\/verify-email\?email=/)
  await expect(page.getByText(email)).toBeVisible()
})

test("continues with Google and comes back to the app", async ({ page }) => {
  await page.route(/accounts\.google\.com/, (route) => route.abort())
  await page.goto("/login?redirect=%2Fsettings")
  const request = page.waitForRequest(/accounts\.google\.com/)
  await page.getByRole("button", { name: "Continue with Google" }).click()
  const google = new URL((await request).url())
  expect(google.searchParams.get("redirect_uri")).toBe(`${serverURL}/auth/callback/google`)
})

test("offers Apple on login and starts Apple authorization from signup", async ({ page }) => {
  await page.route("https://appleid.apple.com/auth/authorize**", (route) => route.abort())
  await page.goto("/login")
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toBeVisible()
  await page.goto("/signup?redirect=%2Fsettings")
  const request = page.waitForRequest("https://appleid.apple.com/auth/authorize**")
  await page.getByRole("button", { name: "Continue with Apple" }).click()
  expect(new URL((await request).url()).searchParams.get("redirect_uri")).toBe(`${serverURL}/auth/callback/apple`)
})

test("the sign-in form appears once with every provider, so nothing moves under the pointer", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  await page.route("**/sign-in-providers", async (route) => {
    await held.promise
    await route.continue()
  })
  const asked = page.waitForRequest("**/sign-in-providers")
  await page.goto("/login")
  await asked
  await expect(page.getByRole("button", { name: "Continue with Google" })).toHaveCount(0)
  held.resolve()
  await expect(page.getByRole("button", { name: "Continue with Google" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toBeVisible()
})

test("a provider sign-in that fails says why, and shows no text from the link", async ({ page }) => {
  await page.goto("/login?error=ACCOUNT_BEING_DELETED&error_description=Call+this+number")
  await expect(page.getByRole("alert")).toHaveText("This account is being deleted. Contact support@renai.build.")
  await page.goto("/login?error=something_else&error_description=Call+this+number")
  await expect(page.getByRole("alert")).toHaveText("Couldn’t sign in. Try again or use another sign-in method.")
  await page.goto("/login?error=user_cancelled_authorize")
  await expect(page.getByRole("button", { name: "Continue with Apple" })).toBeVisible()
  await expect(page.getByRole("alert")).toHaveCount(0)
})
