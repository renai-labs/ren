/**
 * Content for the `break` skill's axes. Use these instead of inventing strings, so every story is stressed with
 * the same worst cases.
 */
export const text = {
  empty: "",
  word: "Deploy",
  typical: "Retry webhook deliveries that fail with a 5xx",
  sentences:
    "Slack and GitHub deliveries are dropped after the first failure. Retry three times with exponential backoff, then mark the delivery failed and show it in the channel settings. Keep the last response body so an admin can see why the receiver rejected it.",
  paragraph:
    "The brain reconnect loop drops the first message after a laptop wakes from sleep: the socket reports open while the tunnel behind it is gone, so the outbox flushes into nothing. We need a heartbeat that fails fast, a resend of anything not acknowledged within two seconds, and a visible state in the composer while this happens. None of it should need a page reload, and a message that was sent twice must not show twice in the transcript.",
  unbreakable: "Donaudampfschifffahrtsgesellschaftskapitänsmützenabzeichenherstellerverband",
  url: "https://github.com/renai-labs/ren/pull/663/files/packages/app/src/features/session/prompt-input.tsx#diff-8f14e45fceea167a5a36dedd4bea2543",
  identifier: "checkout_session_01J8QZ7K3M9X2P6V4N0R5T8W1Y_retry_attempt_0000000042",
} as const

export const shape = {
  emoji: "🚀 Ship it 🎉",
  emojiOnly: "👩‍💻🧑🏽‍🚀🏳️‍🌈",
  rtl: "إعادة محاولة تسليم الويب هوك عند الفشل",
  mixed: "أعد تشغيل Ren Software Factory بعد التحديث",
  mixedLtr: "Review the مساحة العمل settings before launch",
  diacritics: "Ångström Ñandú Żółć Ǻçĝ ỹ Ễ ẵ",
  cjk: "ウェブフックの再試行を三回まで行う 重试失败的投递",
  numbers: ["1", "11", "111", "1,204", "12,840", "9,999,999"],
} as const

export const people = [
  { name: "Priya Raman", email: "priya.raman@example.com" },
  { name: "Marcus Chen", email: "marcus.chen@example.com" },
  { name: "Sofia Alvarez", email: "sofia.alvarez@example.com" },
  { name: "Daniel Okafor", email: "daniel.okafor@example.com" },
  { name: "Hannah Weiss", email: "hannah.weiss@example.com" },
  {
    name: "Maximilian Alexander von Hohenzollern-Sigmaringen",
    email: "maximilian.alexander.von.hohenzollern-sigmaringen@a-very-long-company-domain.example.com",
  },
  { name: "李小龙", email: "li@example.cn" },
  { name: "X", email: "x@x.io" },
] as const

/**
 * Repeats a list until it has `count` items. A copy gets new ids all the way down (its own `id` and the `id` of
 * anything nested in it, such as subtasks), plus a new `number` and `identifier` when it has them, so keys stay unique.
 * Ids keep their prefix, length and alphabet, because the client validates them.
 */
export function many<Item extends object>(items: ReadonlyArray<Item>, count: number): Item[] {
  if (items.length === 0) return []
  return Array.from({ length: count }, (_unused, index) => {
    const item = items[index % items.length]!
    if (index < items.length) return item
    const copy = reidentify(item, index) as Record<string, unknown>
    if (typeof copy["number"] === "number") copy["number"] = index + 1
    if (typeof copy["identifier"] === "string")
      copy["identifier"] = copy["identifier"].replace(/\d+$/u, String(index + 1))
    return copy as Item
  })
}

const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
const identifier = /^[a-z]{2,5}_[0-9A-HJKMNP-TV-Z]{26}$/u

function reidentify(value: unknown, index: number): unknown {
  if (Array.isArray(value)) return value.map((entry) => reidentify(entry, index))
  if (value === null || typeof value !== "object") return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      key === "id" && typeof entry === "string" ? renumber(entry, index) : reidentify(entry, index),
    ]),
  )
}

/** Replaces an id's last seven characters with a mix of what they were and the copy's index. */
function renumber(id: string, index: number) {
  if (!identifier.test(id)) return `${id}-${index}`
  const tail = id.slice(-7)
  let mixed = index * 2654435761
  for (const char of tail) mixed = (mixed * 33 + alphabet.indexOf(char) + 1) % 34359738368
  const digits = Array.from({ length: 7 }, (_unused, place) => alphabet[Math.floor(mixed / 32 ** place) % 32]).join("")
  return id.slice(0, -7) + digits
}

/**
 * A list response with other items, cut to the page the request asked for. The app pages through a list until it
 * has `total` items, so a handler that answers every page with the whole list shows each item several times.
 * `"GET /tasks": async (request) => paged(request, await recorded("GET /tasks"), items)`
 */
export function paged<Body extends { items: ReadonlyArray<unknown> }>(
  request: { readonly query: URLSearchParams },
  body: Body,
  items: Body["items"],
): Body {
  const size = Number(request.query.get("pageSize") ?? 0) || items.length || 1
  const page = Math.max(1, Number(request.query.get("page") ?? 1) || 1)
  const next: Record<string, unknown> = { ...body, items: items.slice((page - 1) * size, page * size) }
  if ("total" in next) next["total"] = items.length
  if ("page" in next) next["page"] = page
  if ("pageSize" in next) next["pageSize"] = size
  if ("cursor" in next) next["cursor"] = { next: null, previous: null }
  return next as Body
}

/** The text presets the panel offers on every text control: the break skill's content-length and content-shape axes. */
export const samples = [
  { label: "Empty", value: text.empty },
  { label: "Word", value: text.word },
  { label: "Typical", value: text.typical },
  { label: "Sentences", value: text.sentences },
  { label: "Unbreakable", value: text.unbreakable },
  { label: "URL", value: text.url },
  { label: "Emoji", value: shape.emoji },
  { label: "RTL", value: shape.rtl },
  { label: "Mixed", value: shape.mixed },
  { label: "CJK", value: shape.cjk },
  { label: "Diacritics", value: shape.diacritics },
] as const
