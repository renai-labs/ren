// oxlint-disable-next-line ren/no-comments -- CloudFront Functions run plain JavaScript, so JSDoc is the only way to type the event
/** @param {{ response: { statusCode: number, headers: Record<string, { value: string } | undefined> } }} event */
function handler(event) {
  var response = event.response
  var type = response.headers["content-type"] ? response.headers["content-type"].value : ""
  if (type.indexOf("text/html") === 0 || type.indexOf("text/markdown") === 0) {
    response.headers.vary = { value: "Accept, Accept-Encoding" }
  }
  return response
}
