var site = [
  "/blog",
  "/contact",
  "/delete-account",
  "/demo",
  "/docs",
  "/pricing",
  "/privacy",
  "/raw",
  "/support",
  "/templates",
  "/terms",
  "/use-cases",
  "/vs",
  "/why",
]
// oxlint-disable-next-line ren/no-comments -- Terraform inserts the app's generated full paths here.
/** @type {string[]} */
var appRoutes = []
var hint = "ren_signed_in"
var missing = [
  "# Page not found",
  "",
  "There is no page at this address on the Ren site.",
  "",
  "- [llms.txt](/llms.txt): the documentation index for agents",
  "- [Sitemap](/sitemap-index.xml): every page on the site",
  "- [Home](/index.md): what Ren is",
  "",
].join("\n")
var missingHtml =
  '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
  "<title>Page not found | Ren</title><main><h1>Page not found</h1><p>There is no page at this address on the Ren site.</p>" +
  '<p><a href="/home">Ren home</a> · <a href="/docs/">Documentation</a></p></main></html>'

// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript.
/** @param {string} accept */
function preferredPage(accept) {
  if (!accept) return "index.html"
  var weights = Object.create(null)
  accept
    .toLowerCase()
    .split(",")
    .forEach(function (range) {
      var parts = range.split(";").map(function (part) {
        return part.trim()
      })
      var type = parts[0]
      var quality = parts.slice(1).find(function (part) {
        return part.startsWith("q=")
      })
      var weight = quality ? Number(quality.slice(2)) : 1
      if (weight >= 0 && weight <= 1) weights[type] = Math.max(weight, weights[type] || 0)
    })
  var wildcard = weights["text/*"] ?? weights["*/*"] ?? 0
  var html = weights["text/html"] ?? wildcard
  var markdown = weights["text/markdown"] ?? wildcard
  return markdown > html ? "index.md" : html > 0 ? "index.html" : undefined
}

// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript.
/** @param {string} uri */
function isAppRoute(uri) {
  var segments = uri.replace(/\/$/, "").split("/")
  return appRoutes.some(function (path) {
    var pattern = path.replace(/\/$/, "").split("/")
    return (
      pattern.length === segments.length &&
      pattern.every(function (part, index) {
        return part === segments[index] || (part.startsWith("$") && segments[index] !== "")
      })
    )
  })
}

function query(querystring) {
  var pairs = []
  Object.keys(querystring).forEach(function (key) {
    var each = querystring[key].multiValue || [querystring[key]]
    each.forEach(function (item) {
      pairs.push(item.value === "" ? key : key + "=" + item.value)
    })
  })
  return pairs.length === 0 ? "" : "?" + pairs.join("&")
}

// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript, so JSDoc is the only way to type the event
/** @param {{ request: { uri: string, method: string, querystring: Record<string, { value: string, multiValue?: Array<{ value: string }> }>, cookies: Record<string, { value: string } | undefined>, headers: Record<string, { value: string, multiValue?: Array<{ value: string }> } | undefined> } }} event */
function handler(event) {
  var request = event.request
  var uri = request.uri
  var file = uri.split("/").pop().indexOf(".") !== -1
  if (uri === "/app" || (uri.startsWith("/app/") && !file)) {
    var cookies = {}
    cookies[hint] = { value: "1", attributes: "Path=/; Max-Age=7776000; Secure; SameSite=Lax" }
    return {
      statusCode: 302,
      statusDescription: "Found",
      headers: { location: { value: (uri.slice(4) || "/") + query(request.querystring) } },
      cookies: cookies,
    }
  }
  if (uri === "/install") {
    request.uri = "/ren/install.sh"
    return request
  }
  if (uri === "/onboard") {
    request.uri = "/onboard.md"
    return request
  }
  if (uri === "/.well-known/api-catalog" || uri.startsWith("/ren/") || file) {
    return request
  }
  var accept = request.headers.accept
  var page = preferredPage(
    accept
      ? (accept.multiValue || [accept])
          .map(function (item) {
            return item.value
          })
          .join(",")
      : "",
  )
  var vary = { value: "Accept, Accept-Encoding" }
  if (!page) return { statusCode: 406, statusDescription: "Not Acceptable", headers: { vary: vary } }
  if (uri === "/") {
    request.uri = request.cookies[hint] && page === "index.html" ? "/app/index.html" : "/" + page
  } else if (uri === "/home" || uri === "/home/") {
    request.uri = "/" + page
  } else if (/^\/templates(?:\/[^/]+)?\/?$/.test(uri)) {
    request.uri = "/templates/" + page
  } else if (
    site.some(function (path) {
      return uri === path || uri.startsWith(path + "/")
    })
  ) {
    request.uri = uri.endsWith("/") ? uri + page : uri + "/" + page
  } else if (page === "index.html" && isAppRoute(uri)) {
    request.uri = "/app/index.html"
  } else {
    var markdown = page === "index.md"
    return {
      statusCode: 404,
      statusDescription: "Not Found",
      headers: {
        "content-type": { value: (markdown ? "text/markdown" : "text/html") + "; charset=utf-8" },
        vary: vary,
      },
      body: request.method === "HEAD" ? undefined : { encoding: "text", data: markdown ? missing : missingHtml },
    }
  }
  return request
}
