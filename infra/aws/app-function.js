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
/** @param {{ request: { uri: string, querystring: Record<string, { value: string, multiValue?: Array<{ value: string }> }>, cookies: Record<string, { value: string } | undefined>, headers: Record<string, { value: string } | undefined> } }} event */
function handler(event) {
  var request = event.request
  var uri = request.uri
  var accept = request.headers.accept ? request.headers.accept.value : ""
  var page = accept.indexOf("text/markdown") !== -1 && accept.indexOf("text/html") !== 0 ? "index.md" : "index.html"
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
  if (uri === "/templates" || uri.startsWith("/templates/")) {
    request.uri = "/templates/index.html"
    return request
  }
  if (uri === "/") {
    request.uri = request.cookies[hint] && page === "index.html" ? "/app/index.html" : "/" + page
  } else if (uri === "/home" || uri === "/home/") {
    request.uri = "/" + page
  } else if (
    site.some(function (path) {
      return uri === path || uri.startsWith(path + "/")
    })
  ) {
    request.uri = uri.endsWith("/") ? uri + page : uri + "/" + page
  } else if (page === "index.md") {
    return {
      statusCode: 404,
      statusDescription: "Not Found",
      headers: {
        "content-type": { value: "text/markdown; charset=utf-8" },
        vary: { value: "Accept, Accept-Encoding" },
      },
      body: { encoding: "text", data: missing },
    }
  } else {
    request.uri = "/app/index.html"
  }
  return request
}
