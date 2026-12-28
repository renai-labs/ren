import type { APIRoute } from "astro"

export const GET: APIRoute = () =>
  new Response(`User-agent: *\n\nSitemap: ${import.meta.env.SITE}/sitemap-index.xml\n`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
