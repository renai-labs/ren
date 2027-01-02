var site = [
  "/blog",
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
var moved = {
  blueprints: "apps",
  "channels/email": "channels",
  "channels/linear": "channels",
  "channels/telegram": "channels",
  "channels/whatsapp": "channels",
  "custom-mcps": "apps",
  environments: "machines",
  faq: "index",
  "guides/integrate/github": "channels/github",
  organisation: "organization",
  organizations: "organization",
  overview: "index",
  projects: "spaces",
  schedules: "automations",
  skills: "apps",
  storage: "drive",
  "surfaces/cli": "developers/cli",
  "surfaces/mcp": "developers/mcp",
  "surfaces/sdk": "developers/api",
  "surfaces/web-app": "chats",
}
var hint = "ren_signed_in"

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

// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript, so JSDoc is the only way to type the path
/** @param {string} uri */
function movedDocs(uri) {
  if (uri.startsWith("/docs/migrate/")) return "/docs/developers/import-agent/"
  var match = /^\/docs\/(concepts\/)?(.+?)\/?$/.exec(uri)
  if (!match) return undefined
  var page = Object.keys(moved).indexOf(match[2]) === -1 ? match[1] && match[2] : moved[match[2]]
  if (!page) return undefined
  return page === "index" ? "/docs/" : "/docs/" + page + "/"
}

// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript, so JSDoc is the only way to type the event
/** @param {{ request: { uri: string, querystring: Record<string, { value: string, multiValue?: Array<{ value: string }> }>, cookies: Record<string, { value: string } | undefined> } }} event */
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
  if (uri.startsWith("/ren/") || file) {
    return request
  }
  var docs = movedDocs(uri)
  if (docs) {
    return {
      statusCode: 301,
      statusDescription: "Moved Permanently",
      headers: { location: { value: docs + query(request.querystring) } },
    }
  }
  if (uri === "/templates" || uri.startsWith("/templates/")) {
    request.uri = "/templates/index.html"
    return request
  }
  if (uri === "/") {
    request.uri = request.cookies[hint] ? "/app/index.html" : "/index.html"
  } else if (uri === "/home" || uri === "/home/") {
    request.uri = "/index.html"
  } else if (
    site.some(function (path) {
      return uri === path || uri.startsWith(path + "/")
    })
  ) {
    request.uri = uri.endsWith("/") ? uri + "index.html" : uri + "/index.html"
  } else {
    request.uri = "/app/index.html"
  }
  return request
}
