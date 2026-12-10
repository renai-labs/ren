import type { APIRoute } from "astro"
import { MACROSCOPE } from "../../components/vs/macroscope-data.js"
import { reviewVsMarkdown } from "../../components/vs/review-vs-markdown.js"

export const GET: APIRoute = () =>
  new Response(reviewVsMarkdown(MACROSCOPE), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
