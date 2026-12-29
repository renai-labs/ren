# @ren/egress

Ren's egress proxy: a fork of [iron-proxy](https://github.com/ironsh/iron-proxy) (Apache-2.0, `LICENSE`) at upstream commit `60ed356`. The upstream README is `README.upstream.md`. The spec is `specs/runtime/credentials/README.md`; the fork changes are listed in `specs/runtime/credentials/references/iron-proxy.md`.

All outbound traffic of a workload (a brain or a hand) goes through the egress. The workload holds only placeholders (`ren:<LABEL>`). The egress asks Ren what each request gets and puts the real values into the request.

```
 workload ──SOCKS5 or HTTP proxy, with a login──▶ egress ──HTTPS JSON, mTLS──▶ Ren (EGRESS_PORT)
                                                    │  POST /egress/v1/authenticate   once per connection
                                                    │  POST /egress/v1/resolve        once per request with a ren: placeholder
                                                    │                                 (kept 30 s; identical calls in flight share one)
 Ren ──HTTPS JSON, mTLS──▶ egress control_listen    │  POST /egress/v1/invalidate     after a delete, move, offboarding, replace
                                                    ▼
                                               upstream (real value, never ren:X)
```

## Fork changes

| Change | Where |
| --- | --- |
| 1. Proxy login (SOCKS5 RFC 1929, HTTP `Proxy-Authorization`), checked by Ren | `internal/proxy/tunnel.go` (`socks5Login`), `internal/proxy/proxy.go` (`renLogin`), `internal/ren/client.go` (`Authenticate`) |
| 2. The login goes with each request; the password does not | `transform.TunnelInfo.ProxyLogin`; resolve sends the `Login` proof |
| 3. The tunnel target and the `Host` name one host | `internal/proxy/proxy.go` (`handleHTTP`) |
| 4. No start without the hook address and certificates; fail closed | `ren.Config.Validate`; a hook that does not answer gives `ren_unavailable` |
| 5. Answer cache, keyed by login, host and placeholders: fresh for Ren's `ttl` (default 30 s), the last allow answer 15 min when Ren does not answer, never a denial, never past the answer's `expiresAt`. An answer or login that was in flight during an invalidate is not kept. Identical requests in flight share one call to Ren; a request after an invalidate starts its own. | `internal/ren/client.go` (`Resolve`, `Authenticate`, `sweep`, `flight`) |
| 6. Invalidate by workload, label or login; a login also closes its connections | `internal/ren/client.go` (`Invalidate`), `internal/ren/handle.go` (`ServeControl`) |
| 7. Placeholders in raw, percent-encoded and `Basic` form, in headers, query and path; a body is never searched or changed; every denial is `403` with `x-ren-egress`; supported ops sent on each resolve | `internal/ren/scan.go`, `internal/ren/handle.go` (`Deny`) |
| 8. Mask: an injected value that comes back in a response header, or in a body of at most 1 MB that is not a stream, is replaced by its placeholder (`ren:MASKED` for a header Ren set). A request with injected values asks the upstream for no encoding. | `internal/ren/mask.go`, `internal/ren/handle.go` |
| 9. Upstream 401 report: after a 401 to a request with `refreshable` labels, drop this copy's answers for them and send `POST /egress/v1/unauthorized` in the background; a 403 `insufficient_scope` sends its `scope` and keeps the answers. One report per label, revision and status per minute per copy. The workload gets the upstream's answer unchanged. | `internal/ren/report.go` (`Observe`), `internal/proxy/proxy.go` (next to `Mask`) |
| 10. A `route` op with `placeholder` removes the first path segment when it is the placeholder, raw or percent-encoded, then appends the rest of the path to the upstream | `internal/ren/scan.go` (`removeFirstSegment`, `routeTarget`) |
| 11. An `awsSign` op removes the request's SigV4 signature, which holds a placeholder, and signs it again with Ren's keys and session token, for the region and service of the removed signature. It signs only the `host`, `x-amz-*` and `Content-MD5` headers (S3 refuses an upload whose `Content-MD5` is not signed), so the headers the egress drops later (`Accept-Encoding`, hop-by-hop) are not signed, and it does not escape an S3 path twice. It signs uploads with an unsigned payload, plain or `aws-chunked` with an unsigned trailer, and refuses a body whose chunks are signed, since each chunk's signature chains from the removed one. The secret and the session token are masked. | `internal/ren/awssign.go`, `internal/ren/scan.go` (`apply`), `internal/ren/mask.go` |
| 12. `tls.passthrough_hosts`: a tunnel whose TLS host name is on the list is passed through without decryption, as in `sni-only` mode, also when the proxy runs in `mitm` mode. Login, pipeline and upstream address checks still apply; nothing is injected. The upstream port is always 443. | `internal/config/config.go` (`TLS.PassthroughHosts`), `internal/proxy/tunnel.go` (`serveTunnelTLS`) |
| 13. Only a request with a `ren:` placeholder asks Ren. Any other request goes on unchanged: a credential goes in only by its placeholder, the login was checked at connect (change 1), and which hosts a workload reaches is the machine provider's rule, not the egress's. | `internal/ren/handle.go` (`Handle`) |
| 14. An upstream response body that breaks before its end, such as a connection that closes in a stream, aborts the response to the workload, as `httputil.ReverseProxy` does, and the audit records the error. The workload never reads a cut body as a whole one. A body that stops because the workload left is a cancel, not an error. | `internal/proxy/proxy.go` (`abortOnBodyBreak`, `bodyReader`) |
| 15. Forward entry (`ren.forward`): an HTTPS listener for the credential requests that a sandbox's forwarder, or a workload that cannot use a proxy, sends with `X-Ren-Target`. `X-Ren-Login: <user>:<password>` is the proxy login: a sandbox's provider adds it outside the sandbox, and any other workload adds its own. The entry has certificate files, or with `acme_host` a Let's Encrypt certificate that it gets on port 443 (TLS-ALPN-01) and renews without a restart. It removes both headers before any other step, refuses any other count of either, checks the login as change 1 does (`403 unknown_workload`, `403 generation_retired` for a login of an old generation, or `403 unavailable` when Ren does not answer and the egress keeps no answer for the login), refuses a target that is not `http` or `https` with one plain host and no user info (`400 host_not_allowed`: no percent-encoded or non-ASCII host, no port out of range, no dot segments), refuses a request without a placeholder (`403 no_placeholder`), and serves the request as a tunnelled request of that login to its target. | `internal/proxy/forward.go` (`handleForward`), `internal/ren/forward.go` (`ForwardConfig`), `cmd/iron-proxy/main.go` |
| 16. Forwarder (`iron-proxy forward`), run in a sandbox in split mode. nf_tables sends the sandbox's outbound TCP (IPv4 and IPv6), and its containers' (`docker0` and `br-*` bridges), to it; it reads the target with `SO_ORIGINAL_DST`. It reads only ports 80, 443 and the ports that the decrypt list names, for every destination, and copies every other port at once. On those ports it waits up to 60 s for the program's first bytes, so a listed port must speak HTTP. TLS whose host is in the decrypt set and whose program offers HTTP is decrypted with a CA made in the sandbox; other TLS is copied. HTTP is a method (of HTTP, WebDAV or CalDAV) and a space; other bytes are copied, inside decrypted TLS over a new TLS connection to the target. Each request with a placeholder (the scan of change 7) goes to the forward entry with `X-Ren-Target`; every other request goes to its target. A request without `Host` names its host by the TLS server name or the address dialed. The decrypt set is the list's hosts, or with `includesAnyHost` every host but a built-in list of hosts that break when decrypted. A host whose program refuses the forwarder's certificate is copied for an hour, for that TLS stack (a fingerprint of its ClientHello, not a program) and that source (the machine or a container), so other TLS stacks keep their credentials there; a host whose target asks for a client certificate is copied for every TLS stack and source. An alert or OpenSSL's bad record MAC is a refusal at once; a close or a reset during the handshake is one only the second time within a minute, since a program stopped mid-handshake closes once. Each refusal is one line in the events file, which the brain or the executor relays to Ren's logs. It reads the decrypt list and the trust bundle again when the files change. | `internal/forward/`, `cmd/iron-proxy/forward.go`, `internal/ren/scan.go` (`HasPlaceholder`) |
| 17. `proxy.upstream_allow_cidrs`: an upstream address inside one of these prefixes is dialed even when a deny prefix covers it. A prefix that holds a metadata address is refused at load, so the metadata addresses stay denied. | `internal/dnsguard/dnsguard.go` (`NewWithAllow`), `internal/config/config.go` (`Proxy.UpstreamAllowCIDRs`), `cmd/iron-proxy/main.go` |
| 18. The request audit records `request_bytes` and `response_bytes`: the body bytes the workload sent and received. A WebSocket or SNI passthrough relay counts every byte after the handshake. Only counts, never content. | `internal/proxy/proxy.go` (`countingBody`, `bodyReader`, `writeResponseCounted`), `internal/proxy/sni_passthrough.go` (`proxyBidi`), `internal/transform/audit.go`, `internal/transform/otelaudit.go` |
| 19. Each answer of the forward entry says whose it is. Only the egress sends `x-ren-egress`; one from a target is removed. When the target gives no answer, the entry sends `502` with `x-ren-egress: upstream_failed`, and `x-ren-sent: false` when no connection to the target opened, else `true`. A request on which no byte passes for 10 minutes ends, and so does each open request of a login that Ren invalidates by its name; an invalidate of the workload leaves them open. `proxy.upstream_response_header_timeout` ends a request sooner when the target does not start its answer in that time. Server-sent events pass one by one; the mask (change 8) holds any other answer to a request with injected values until its end or 1 MB. A stopping egress still serves the entry while it drains, and waits for open requests as for tunnels. A WebSocket through the entry has none of this. | `internal/proxy/forward.go` (`forwarded`), `internal/proxy/proxy.go` (`doUpstream`, `abortOnBodyBreak`, `markIfClientCancel`), `internal/ren/handle.go` (`UpstreamFailed`), `internal/ren/client.go` (`Track`, `Drain`, `Invalidate`) |
| 20. The deny and allow lists check the address where a connection ends: without its zone, loopback for the unspecified address (`0.0.0.0/8`, `::` or no host), and the IPv4 address inside an IPv4-mapped, IPv4-compatible, NAT64 (`64:ff9b::/96`) or 6to4 address. With a deny list, an address that cannot be read is refused. An empty deny list still denies nothing. With `proxy.upstream_proxy` set, the lists check only the address of that proxy. | `internal/dnsguard/dnsguard.go` (`endsOf`, `DialControl`) |

The hook is HTTP and JSON (`@ren/egress-api`), not the upstream gRPC `TransformService`, so that one contract serves Ren's own egress and other proxies.

## Commands

| Command | Does |
| --- | --- |
| `bun run build` | Builds `bin/iron-proxy` for this machine. |
| `bun run test:go` | Runs the Go tests. |
| `bun run certificates [dir]` | Writes development certificates (default `.dev/certs`). |

The scripts use the local `go` when it is Go 1.27 or newer, else Go 1.27 in Docker. `bun run test` in this package does not exist, so `bun turbo test` does not need Go; `packages/server/test/egress.slow.test.ts` builds and runs the fork against Ren.

## Development

1. `bun run --cwd repos/iron-proxy certificates`
2. `docker compose --profile egress up -d` starts the egress with `dev.yaml` (tunnel on `localhost:1080`, control on `localhost:9443`).
3. Start Ren with `EGRESS_PORT=4443`, `EGRESS_TLS_CERT`, `EGRESS_TLS_KEY`, `EGRESS_TLS_CA` (from `.dev/certs`), and `EGRESS_CONTROL_URLS=https://localhost:9443` with `EGRESS_CONTROL_TLS_CERT`, `EGRESS_CONTROL_TLS_KEY`, `EGRESS_CONTROL_TLS_CA`.

## Deployment (README C39)

There is no deployment config in this repository. A deployment must meet these rules:

1. Run at least 2 copies.
2. Put them behind a TCP load balancer with a stable public host name for the tunnel port. E2B dials that name again at each connection (E2B `byop.md`).
3. Set `ren.drain` to `15m` and give the process 15 minutes to stop (for example `terminationGracePeriodSeconds: 900`). On `SIGTERM` the egress takes no new tunnels and keeps open ones until they close or the drain time ends.
4. List every copy's control address in Ren's `EGRESS_CONTROL_URLS`.
5. Keep the default `upstream_deny_cidrs` and add the private ranges (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `100.64.0.0/10`, `fc00::/7`, `169.254.0.0/16`) (README C25).
6. Publish the egress addresses, so customers can allowlist them.
