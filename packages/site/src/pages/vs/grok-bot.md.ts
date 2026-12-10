import type { APIRoute } from "astro"
import { GROK_BOT } from "../../components/vs/grok-bot-data.js"
import { teamVsMarkdown } from "../../components/vs/team-vs-markdown.js"

export const GET: APIRoute = () =>
  new Response(teamVsMarkdown(GROK_BOT), { headers: { "Content-Type": "text/markdown; charset=utf-8" } })
