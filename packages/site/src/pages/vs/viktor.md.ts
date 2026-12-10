import type { APIRoute } from "astro"
import { teamVsMarkdown } from "../../components/vs/team-vs-markdown.js"
import { VIKTOR } from "../../components/vs/viktor-data.js"

export const GET: APIRoute = () =>
  new Response(teamVsMarkdown(VIKTOR), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
