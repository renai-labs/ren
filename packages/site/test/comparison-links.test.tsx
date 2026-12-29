import { expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"
import { Footer } from "../src/components/layout/footer.js"

test("crawlers can follow the site's footer to every comparison without running JavaScript", () => {
  const footer = renderToStaticMarkup(<Footer useCases={[]} />)
  const comparisons = new Bun.Glob("*.astro").scanSync(`${import.meta.dir}/../src/pages/vs`)
  for (const page of comparisons) {
    const href = `/vs/${page.replace(/\.astro$/u, "")}/`
    expect(footer, href).toContain(`href="${href}"`)
  }
})
