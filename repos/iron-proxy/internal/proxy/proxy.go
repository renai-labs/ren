// Package proxy implements the iron-proxy HTTP/HTTPS proxy. The HTTPS
// listener supports two modes: MITM (default), which terminates TLS using a
// CA-signed leaf cert, and SNI-only, which peeks the ClientHello SNI and
// TCP-passthroughs to the upstream without terminating TLS.
package proxy

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ironsh/iron-proxy/internal/certcache"
	"github.com/ironsh/iron-proxy/internal/config"
	"github.com/ironsh/iron-proxy/internal/dnsguard"
	"github.com/ironsh/iron-proxy/internal/mcp"
	"github.com/ironsh/iron-proxy/internal/mcpgateway"
	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/responseretry"
	"github.com/ironsh/iron-proxy/internal/transform"
	"golang.org/x/net/http2"
)

// Proxy is the HTTP/HTTPS proxy server. When Mode is TLSModeMITM, the HTTPS
// listener terminates TLS using certCache; when Mode is TLSModeSNIOnly, the
// listener peeks the SNI from the ClientHello and TCP-passthroughs to the
// upstream without terminating TLS.
type Proxy struct {
	httpServer           *http.Server
	httpsServer          *http.Server
	httpsAddr            string
	tlsMode              string
	tlsListener          net.Listener
	tunnelAddr           string
	tunnelListener       net.Listener
	tunnelDone           chan struct{}
	tunnelClose          sync.Once
	certCache            *certcache.Cache
	pipeline             *transform.PipelineHolder
	transport            *http.Transport
	resolver             *net.Resolver
	guard                *dnsguard.Guard
	mcpPolicy            *mcp.PolicyHolder
	mcpGateway           *mcpgateway.Holder
	responseRetryHandler *responseretry.Handler
	logger               *slog.Logger
	ren                  *ren.Client
	// Ren: fork change 12.
	passthroughHosts map[string]struct{}
	// Ren: fork change 15.
	forwardServer *http.Server
	// Ren: fork change 19. Tests shorten it.
	forwardIdle time.Duration

	// shutdownCtx is canceled by Shutdown to unblock in-flight TCP-passthrough
	// connections that would otherwise sit on blocking Reads.
	shutdownCtx    context.Context
	shutdownCancel context.CancelFunc

	// sniUpstreamPort is the port dialed for SNI-only passthrough. Fixed at
	// 443 in production so a client-supplied CONNECT port cannot pivot an
	// allowlisted hostname onto a different port. Overridable in tests.
	sniUpstreamPort string
	ready           func() bool
}

const notReadyMessage = "proxy is not ready: awaiting control-plane config"

// Options configures Proxy construction.
type Options struct {
	HTTPAddr   string
	HTTPSAddr  string
	TunnelAddr string
	TLSMode    string
	CertCache  *certcache.Cache // required when TLSMode == config.TLSModeMITM
	Pipeline   *transform.PipelineHolder
	Resolver   *net.Resolver
	Guard      *dnsguard.Guard   // nil is treated as an empty (no-op) guard
	MCPPolicy  *mcp.PolicyHolder // optional MCP-aware policy interceptor; nil disables MCP handling
	MCPGateway *mcpgateway.Holder
	// ResponseRetryHandler may add headers and replay the exact transformed
	// request once after selected upstream response statuses.
	ResponseRetryHandler *responseretry.Handler
	Logger               *slog.Logger
	// UpstreamResponseHeaderTimeout overrides the upstream HTTP transport's
	// ResponseHeaderTimeout. Zero falls back to
	// config.DefaultUpstreamResponseHeaderTimeout.
	UpstreamResponseHeaderTimeout time.Duration
	// UpstreamProxy, when non-nil, routes upstream HTTP/HTTPS requests through
	// an upstream SOCKS5/HTTP CONNECT proxy (see http.Transport.Proxy). nil
	// means connect directly. Use config.UpstreamProxy.ProxyFunc to build one.
	UpstreamProxy func(*http.Request) (*url.URL, error)
	// Ready, when non-nil, gates request handling: while it returns false
	// every proxied request is rejected with 503. Managed proxies use it to
	// fail closed until the first control-plane config has been applied, so
	// requests can never pass through un-transformed (leaking placeholder
	// credentials upstream) during startup.
	Ready func() bool
	// Ren, when non-nil, makes every tunnel authenticate with a proxy login
	// that Ren checks, and runs Ren's resolve on every request (Ren fork).
	Ren *ren.Client
	// Ren: fork change 12.
	PassthroughHosts []string
	// Ren: fork change 15. With Ren, ForwardAddr serves the forward entry.
	ForwardAddr string
	ForwardTLS  *tls.Config
}

// New creates a new Proxy. In TLSModeMITM, certCache must be non-nil. In
// TLSModeSNIOnly, certCache is unused and may be nil.
func New(opts Options) *Proxy {
	if opts.TLSMode == "" {
		opts.TLSMode = config.TLSModeMITM
	}
	shutdownCtx, shutdownCancel := context.WithCancel(context.Background())
	guard := opts.Guard
	if guard == nil {
		guard, _ = dnsguard.New(nil)
	}
	p := &Proxy{
		ready:                opts.Ready,
		httpsAddr:            opts.HTTPSAddr,
		tlsMode:              opts.TLSMode,
		tunnelAddr:           opts.TunnelAddr,
		tunnelDone:           make(chan struct{}),
		certCache:            opts.CertCache,
		pipeline:             opts.Pipeline,
		transport:            buildTransport(opts.Resolver, guard, opts.UpstreamResponseHeaderTimeout, opts.UpstreamProxy),
		resolver:             opts.Resolver,
		guard:                guard,
		mcpPolicy:            opts.MCPPolicy,
		mcpGateway:           opts.MCPGateway,
		responseRetryHandler: opts.ResponseRetryHandler,
		logger:               opts.Logger,
		ren:                  opts.Ren,
		passthroughHosts:     make(map[string]struct{}, len(opts.PassthroughHosts)),
		forwardIdle:          10 * time.Minute,
		shutdownCtx:          shutdownCtx,
		shutdownCancel:       shutdownCancel,
	}

	for _, host := range opts.PassthroughHosts {
		p.passthroughHosts[strings.ToLower(host)] = struct{}{}
	}

	p.httpServer = &http.Server{
		Addr:    opts.HTTPAddr,
		Handler: http.HandlerFunc(p.handleDirectHTTP),
	}

	p.httpsServer = &http.Server{
		Addr:    opts.HTTPSAddr,
		Handler: http.HandlerFunc(p.handleDirectHTTP),
		TLSConfig: &tls.Config{
			GetCertificate: p.getCertificate,
		},
	}
	// Enable HTTP/2 on the HTTPS listener (adds h2 to the TLS ALPN and serves
	// negotiated conns through the existing handler); zero config never errors.
	_ = http2.ConfigureServer(p.httpsServer, &http2.Server{})

	if opts.ForwardAddr != "" && opts.Ren != nil {
		p.forwardServer = &http.Server{
			Addr:              opts.ForwardAddr,
			Handler:           http.HandlerFunc(p.handleForward),
			ReadHeaderTimeout: 10 * time.Second,
			TLSConfig:         opts.ForwardTLS,
		}
		_ = http2.ConfigureServer(p.forwardServer, &http2.Server{}) // zero config never errors
	}

	return p
}

// ListenAndServe starts the HTTP, HTTPS, and (optionally) tunnel and Ren
// forward listeners. It blocks until any server has stopped.
func (p *Proxy) ListenAndServe() error {
	errc := make(chan error, 4)

	go func() {
		ln, err := net.Listen("tcp", p.httpServer.Addr)
		if err != nil {
			errc <- fmt.Errorf("http listen: %w", err)
			return
		}
		p.logger.Info("http proxy starting", slog.String("addr", ln.Addr().String()))
		errc <- fmt.Errorf("http: %w", p.httpServer.Serve(ln))
	}()

	go func() {
		if p.tlsMode == config.TLSModeSNIOnly {
			errc <- p.serveHTTPSSNI()
		} else {
			errc <- p.serveHTTPSMITM()
		}
	}()

	if p.tunnelAddr != "" {
		go func() {
			errc <- fmt.Errorf("tunnel: %w", p.listenTunnel())
		}()
	}

	if p.forwardServer != nil {
		go func() {
			p.logger.Info("ren forward entry starting", slog.String("addr", p.forwardServer.Addr))
			errc <- fmt.Errorf("forward: %w", p.forwardServer.ListenAndServeTLS("", ""))
		}()
	}

	return <-errc
}

// serveHTTPSMITM terminates TLS on the HTTPS listener and serves requests
// through handleHTTP with leaf certs minted by the configured CA.
func (p *Proxy) serveHTTPSMITM() error {
	ln, err := net.Listen("tcp", p.httpsAddr)
	if err != nil {
		return fmt.Errorf("https listen: %w", err)
	}
	tlsLn := tls.NewListener(ln, p.httpsServer.TLSConfig)
	p.tlsListener = tlsLn
	p.logger.Info("https proxy starting", slog.String("addr", ln.Addr().String()))
	return fmt.Errorf("https: %w", p.httpsServer.Serve(tlsLn))
}

// serveHTTPSSNI runs the HTTPS listener in sni-only mode: accepts raw TCP
// connections, peeks the ClientHello SNI, and TCP-passthroughs to upstream
// without terminating TLS.
func (p *Proxy) serveHTTPSSNI() error {
	ln, err := net.Listen("tcp", p.httpsAddr)
	if err != nil {
		return fmt.Errorf("https listen: %w", err)
	}
	p.tlsListener = ln
	p.logger.Info("https proxy starting (sni-only)", slog.String("addr", ln.Addr().String()))
	for {
		conn, err := ln.Accept()
		if err != nil {
			if p.shutdownCtx.Err() != nil || errors.Is(err, net.ErrClosed) {
				return nil
			}
			p.logger.Warn("https accept error", slog.String("error", err.Error()))
			continue
		}
		go p.handleSNIPassthrough(conn)
	}
}

// Shutdown gracefully stops all servers.
func (p *Proxy) Shutdown(ctx context.Context) error {
	// Cancel shutdownCtx first so any in-flight TCP-passthrough proxyBidi
	// goroutines close their connections and unblock their blocking Reads.
	p.shutdownCancel()

	errHTTP := p.httpServer.Shutdown(ctx)

	var errHTTPS error
	if p.tlsMode == config.TLSModeSNIOnly {
		if p.tlsListener != nil {
			_ = p.tlsListener.Close()
		}
	} else {
		errHTTPS = p.httpsServer.Shutdown(ctx)
	}

	p.CloseTunnelListener()

	if p.forwardServer != nil {
		_ = p.forwardServer.Shutdown(ctx) // the HTTP and HTTPS errors are the ones reported
	}

	if errHTTP != nil {
		return errHTTP
	}
	return errHTTPS
}

func (p *Proxy) getCertificate(hello *tls.ClientHelloInfo) (*tls.Certificate, error) {
	if p.certCache == nil {
		return nil, fmt.Errorf("cert cache not configured")
	}
	if hello.ServerName == "" {
		return nil, fmt.Errorf("no SNI provided")
	}
	return p.certCache.GetOrCreate(hello.ServerName)
}

// beginPipelineRun snapshots the current pipeline and returns a finish
// function that computes Duration and emits the audit record. The caller is
// responsible for populating result.Action, StatusCode, traces, and Err
// before finish runs — typically via defer. StartedAt is set here.
func (p *Proxy) beginPipelineRun(result *transform.PipelineResult) (*transform.Pipeline, func()) {
	pl := p.pipeline.Load()
	result.StartedAt = time.Now()
	return pl, func() {
		result.Duration = time.Since(result.StartedAt)
		pl.EmitAudit(result)
	}
}

func (p *Proxy) isReady() bool {
	return p.ready == nil || p.ready()
}

func markNotReady(result *transform.PipelineResult) {
	result.Action = transform.ActionReject
	result.StatusCode = http.StatusServiceUnavailable
	result.RequestTransforms = append(result.RequestTransforms, transform.TransformTrace{
		Name:   "ready",
		Action: transform.ActionReject,
		Annotations: map[string]any{
			"reason": "awaiting_control_plane_config",
		},
	})
}

func notReadyResponse() *http.Response {
	return &http.Response{
		StatusCode: http.StatusServiceUnavailable,
		Status:     "503 " + http.StatusText(http.StatusServiceUnavailable),
		Header:     http.Header{"Content-Type": []string{"text/plain; charset=utf-8"}},
		Body:       io.NopCloser(strings.NewReader(notReadyMessage + "\n")),
	}
}

func (p *Proxy) handleDirectHTTP(w http.ResponseWriter, r *http.Request) {
	p.handleHTTP(w, r, nil)
}

// handleHTTP is the core HTTP request handler. tunnelInfo is non-nil only
// when r originated inside a CONNECT/SOCKS5 tunnel.
func (p *Proxy) handleHTTP(w http.ResponseWriter, r *http.Request, tunnelInfo *transform.TunnelInfo) {
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}

	host := r.Host
	if host == "" {
		http.Error(w, "missing Host header", http.StatusBadRequest)
		return
	}

	// Reject paths with "." or ".." segments. Policy rules (allowlist,
	// secrets, etc.) match against the raw request path, but an upstream
	// may canonicalize "/public/../admin" to "/admin" and serve a resource
	// the rule was meant to protect. Rejecting up front avoids the gap.
	if containsDotSegments(r.URL.Path) {
		http.Error(w, "path contains dot segments", http.StatusBadRequest)
		return
	}

	// Validate SNI matches Host header on TLS connections
	if r.TLS != nil {
		hostOnly := r.Host
		if h, _, err := net.SplitHostPort(hostOnly); err == nil {
			hostOnly = h
		}
		if r.TLS.ServerName != hostOnly {
			p.logger.Warn("SNI/Host mismatch",
				slog.String("sni", r.TLS.ServerName),
				slog.String("host", r.Host),
			)
			http.Error(w, "SNI and Host header mismatch", http.StatusBadRequest)
			return
		}
	}

	// Ren: a request inside a tunnel must go to the host the tunnel was opened
	// for, so the CONNECT target, SNI and Host name one host (fork change 3).
	// The forward entry sets the tunnel target (fork change 15).
	if p.ren != nil {
		if tunnelInfo == nil || tunnelInfo.ProxyLogin == "" {
			p.writeResponse(w, ren.Deny("unknown_workload", ""))
			return
		}
		targetHost, _, err := net.SplitHostPort(tunnelInfo.Target)
		if err != nil {
			targetHost = tunnelInfo.Target
		}
		requestHost := r.Host
		if h, _, err := net.SplitHostPort(requestHost); err == nil {
			requestHost = h
		}
		if !strings.EqualFold(targetHost, requestHost) {
			p.logger.Warn("tunnel target and Host differ",
				slog.String("target", tunnelInfo.Target),
				slog.String("host", r.Host),
			)
			p.writeResponse(w, ren.Deny("host_mismatch", ""))
			return
		}
	}

	// Clone tunnelInfo so a transform that mutates the annotations map can't
	// leak state into sibling requests that share the same tunnel.
	tctx := &transform.TransformContext{
		Logger: p.logger,
		Mode:   transform.ModeMITM,
		Tunnel: cloneTunnelInfo(tunnelInfo),
	}
	if r.TLS != nil {
		tctx.SNI = r.TLS.ServerName
	}

	result := &transform.PipelineResult{
		Host:       r.Host,
		Method:     r.Method,
		Path:       r.URL.Path,
		RemoteAddr: r.RemoteAddr,
		SNI:        tctx.SNI,
		Mode:       transform.ModeMITM,
		Tunnel:     tctx.Tunnel,
	}
	pl, finish := p.beginPipelineRun(result)
	defer finish()

	if !p.isReady() {
		markNotReady(result)
		http.Error(w, notReadyMessage, http.StatusServiceUnavailable)
		return
	}

	bodyLimits := pl.BodyLimits()
	// Ren: count the body bytes the workload sends (fork change 18). The
	// transport reads the body on its own goroutine, so the count is atomic;
	// this defer runs before finish emits the audit.
	sent := &countingBody{ReadCloser: r.Body}
	defer func() { result.RequestBytes += sent.n.Load() }()
	// Wrap request body for lazy buffering by transforms.
	r.Body = transform.NewBufferedBody(sent, bodyLimits.MaxRequestBodyBytes)

	// Run request transforms
	rejectResp, err := pl.ProcessRequest(r.Context(), tctx, r, &result.RequestTransforms)
	// Copy any captured request body from the body_capture transform's side
	// channel onto the PipelineResult so the audit emitters can render it as
	// a top-level field. Done unconditionally so reject + error paths still
	// preserve the captured body (matches MCP's behavior at line ~333 below).
	result.BodyCapture = tctx.BodyCapture
	if err != nil {
		if markIfClientCancel(r, err, result) {
			return
		}
		result.Action = transform.ActionContinue // error, not reject
		result.StatusCode = http.StatusBadGateway
		result.Err = err
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}
	if rejectResp != nil {
		result.Action = transform.ShortCircuitAction(result.RequestTransforms)
		result.StatusCode = rejectResp.StatusCode
		p.writeResponse(w, rejectResp)
		return
	}

	// Ren: ask Ren what this request gets and carry out its ops. A denial,
	// or a placeholder left after the ops, is never forwarded.
	var renApplied *ren.Applied
	if p.ren != nil {
		denied, applied := p.ren.Handle(r.Context(), r, tctx.Tunnel.ProxyLogin)
		if denied != nil {
			result.Action = transform.ActionReject
			result.StatusCode = denied.StatusCode
			p.writeResponse(w, denied)
			return
		}
		renApplied = applied
		// Ren's step may have read and replaced the body; the upstream request
		// reads it as a BufferedBody again.
		if _, buffered := r.Body.(*transform.BufferedBody); !buffered {
			r.Body = transform.NewBufferedBody(r.Body, bodyLimits.MaxRequestBodyBytes)
		}
	}

	// MCP policy: evaluate the request against any matching MCP server. Runs
	// after the transform pipeline so allowlist/secrets have already applied.
	// Snapshot once per request so a hot-swap mid-request stays consistent.
	mcpPolicy := p.mcpPolicy.Load()
	var mcpServer *mcp.Server
	var mcpTrace *mcp.Trace
	if mcpPolicy != nil {
		if s := mcpPolicy.MatchServer(r); s != nil {
			mcpServer = s
			mcpTrace = &mcp.Trace{Server: s.Name}
			result.MCP = mcpTrace
			rejectResp, err := mcpPolicy.EvaluateRequest(s, r, mcpTrace)
			if err != nil {
				if markIfClientCancel(r, err, result) {
					return
				}
				result.Action = transform.ActionContinue
				result.StatusCode = http.StatusBadGateway
				result.Err = err
				http.Error(w, "bad gateway", http.StatusBadGateway)
				return
			}
			if rejectResp != nil {
				result.Action = transform.ActionReject
				result.StatusCode = rejectResp.StatusCode
				p.writeResponse(w, rejectResp)
				return
			}
		}
	}

	// WebSocket upgrade: hijack and proxy bidirectionally
	if isWebSocketUpgrade(r) {
		result.Action = transform.ActionContinue
		result.StatusCode = http.StatusSwitchingProtocols
		p.handleWebSocket(w, r, scheme, host, result)
		return
	}

	upstreamScheme := scheme
	upstreamHost := host
	upstreamPath := r.URL.Path
	upstreamRawPath := r.URL.RawPath
	upstreamURL := ""
	if renApplied != nil && renApplied.Upstream != nil {
		upstreamURL = renApplied.Upstream.String()
	}

	if mcpServer != nil {
		gateway := p.mcpGateway.Load()
		if route := gateway.Match(r); route != nil {
			applied, err := route.Apply(r.Context(), r)
			if err != nil {
				if markIfClientCancel(r, err, result) {
					return
				}
				result.Action = transform.ActionContinue
				result.StatusCode = http.StatusBadGateway
				result.Err = err
				http.Error(w, "bad gateway", http.StatusBadGateway)
				return
			}
			upstreamURL = applied.RequestURL
			mcpTrace.SetGateway(map[string]any{
				"route":                applied.Name,
				"upstream":             applied.Upstream,
				"credentials_injected": applied.InjectedCredentialIDs,
			})
		}
	}

	// Build upstream request. Use r.URL (which transforms may have modified)
	// rather than r.RequestURI (which is immutable). Preserve RawPath so
	// percent-encoded reserved characters like %2F survive to the upstream —
	// some APIs (e.g. GCS object names) treat decoded vs encoded slashes as
	// distinct path segments.
	if upstreamURL == "" {
		upstreamURL = (&url.URL{
			Scheme:   upstreamScheme,
			Host:     upstreamHost,
			Path:     upstreamPath,
			RawPath:  upstreamRawPath,
			RawQuery: r.URL.RawQuery,
		}).String()
	}

	reqBody := transform.RequireBufferedBody(r.Body)
	// Check Len() before StreamingReader(), which clears the original reader.
	reqBodyLen := reqBody.Len()
	upstreamReq, err := http.NewRequestWithContext(r.Context(), r.Method, upstreamURL, io.NopCloser(reqBody.StreamingReader()))
	if err != nil {
		result.Action = transform.ActionContinue
		result.StatusCode = http.StatusBadGateway
		result.Err = err
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}
	copyHeaders(upstreamReq.Header, r.Header)
	sanitizeUpstreamHeaders(upstreamReq.Header)
	// If a transform buffered the request body, set ContentLength so the
	// upstream receives a Content-Length header instead of chunked encoding.
	// Otherwise, preserve the original Content-Length from the client.
	if reqBodyLen >= 0 {
		upstreamReq.ContentLength = int64(reqBodyLen)
	} else {
		upstreamReq.ContentLength = r.ContentLength
	}
	// Ren: an empty body goes as no body. Over HTTP/2 a non-nil body of
	// length 0 has an unknown length, so the request leaves without a
	// content-length; a hop that converts it to HTTP/1.1 then sends a POST
	// that Bun answers with 411.
	if upstreamReq.ContentLength == 0 {
		upstreamReq.Body = http.NoBody
	}

	var replayBody []byte
	replayable := false
	responseRetryEnabled := p.responseRetryHandler != nil && responseRetryEligible(upstreamReq)
	if responseRetryEnabled {
		upstreamReq.Body, replayBody, replayable, err = prepareReplayBody(
			upstreamReq.Body,
			upstreamReq.ContentLength,
			bodyLimits.MaxRequestBodyBytes,
		)
		if err != nil {
			result.Action = transform.ActionContinue
			result.StatusCode = http.StatusBadGateway
			result.Err = err
			http.Error(w, "bad gateway", http.StatusBadGateway)
			return
		}
		if replayable {
			upstreamReq.ContentLength = int64(len(replayBody))
		}
	}

	resp, err := p.doUpstream(upstreamReq)
	if err != nil {
		if markIfClientCancel(r, err, result) {
			return
		}
		result.Action = transform.ActionContinue
		result.StatusCode = http.StatusBadGateway
		result.Err = err
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}
	defer resp.Body.Close()

	if responseRetryEnabled {
		chargeStarted := time.Now()
		decision, replay, retryErr := p.responseRetryHandler.Decide(r.Context(), upstreamReq, resp, replayable)
		if retryErr != nil {
			p.logger.Warn("response retry authorization failed", slog.String("error", retryErr.Error()))
		}
		if replay {
			_ = resp.Body.Close() // The 402 body is never returned after authorization.
			replayReq := upstreamReq.Clone(r.Context())
			replayReq.Body = io.NopCloser(bytes.NewReader(replayBody))
			replayReq.ContentLength = int64(len(replayBody))
			replayReq.Header = upstreamReq.Header.Clone()
			for name, values := range decision.Headers {
				replayReq.Header.Del(name)
				for _, value := range values {
					replayReq.Header.Add(name, value)
				}
			}
			if decision.Traceparent != "" {
				replayReq.Header.Set("Traceparent", decision.Traceparent)
			}
			replayStarted := time.Now()
			resp, err = p.doUpstream(replayReq)
			completionTraceparent := decision.Traceparent
			if completionTraceparent == "" {
				completionTraceparent = upstreamReq.Header.Get("Traceparent")
			}
			if err != nil {
				p.completeResponseRetry(
					r.Context(),
					decision.AttemptID,
					nil,
					"upstream_transport_error",
					completionTraceparent,
					time.Since(replayStarted),
					time.Since(chargeStarted),
				)
				if markIfClientCancel(r, err, result) {
					return
				}
				result.Action = transform.ActionContinue
				result.StatusCode = http.StatusBadGateway
				result.Err = err
				http.Error(w, "bad gateway", http.StatusBadGateway)
				return
			}
			defer resp.Body.Close()
			p.completeResponseRetry(
				r.Context(),
				decision.AttemptID,
				resp,
				"",
				completionTraceparent,
				time.Since(replayStarted),
				time.Since(chargeStarted),
			)
		}
	}

	// Wrap response body for lazy buffering by transforms.
	resp.Body = transform.NewBufferedBody(resp.Body, bodyLimits.MaxResponseBodyBytes)

	// Run response transforms
	finalResp, err := pl.ProcessResponse(r.Context(), tctx, r, resp, &result.ResponseTransforms)
	if err != nil {
		if markIfClientCancel(r, err, result) {
			return
		}
		result.Action = transform.ActionContinue
		result.StatusCode = http.StatusBadGateway
		result.Err = err
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}

	result.Action = transform.ShortCircuitAction(result.ResponseTransforms)
	result.StatusCode = finalResp.StatusCode

	// MCP response wrapping: filter tools/list payloads and other JSON-RPC
	// messages on streams from a matched MCP server. WrapResponseBody
	// returns a *transform.BufferedBody (or the original body untouched)
	// so the proxy's streamSSE/writeResponse paths can consume it directly.
	if mcpServer != nil && mcpPolicy != nil {
		ct := finalResp.Header.Get("Content-Type")
		wrapped, err := mcpPolicy.WrapResponseBody(mcpServer, ct, finalResp.Body, mcpTrace)
		if err != nil {
			p.logger.Warn("mcp response wrap error", slog.String("error", err.Error()))
		} else if wrapped != nil {
			finalResp.Body = wrapped
		}
	}

	// Ren: an injected value never goes back to the workload (README fork changes, Mask).
	renApplied.Mask(finalResp)
	// Ren: an upstream 401 or scope challenge on a refreshable credential is reported (fork change 9).
	p.ren.Observe(renApplied, finalResp)

	// SSE: stream with flushing
	if isSSE(finalResp) {
		abortOnBodyBreak(r, p.streamSSE(w, finalResp, &result.ResponseBytes), result)
		return
	}

	abortOnBodyBreak(r, p.writeResponseCounted(w, finalResp, &result.ResponseBytes), result)
}

// Ren: a broken upstream body aborts the response (fork change 14).
func abortOnBodyBreak(r *http.Request, err error, result *transform.PipelineResult) {
	// Ren: a write to a client that takes no bytes fails without a body error (fork change 19).
	if entry, ok := r.Context().Value(forwardedKey{}).(*forwarded); ok && endedByEntry(context.Cause(entry.upstream)) {
		err = context.Cause(entry.upstream)
	}
	if err == nil {
		return
	}
	if !endedByEntry(err) && (errors.Is(r.Context().Err(), context.Canceled) || errors.Is(err, context.Canceled)) {
		result.ClientCanceled = true
		return
	}
	result.Err = err
	panic(http.ErrAbortHandler)
}

type multiReadCloser struct {
	io.Reader
	io.Closer
}

func prepareReplayBody(body io.ReadCloser, contentLength, limit int64) (io.ReadCloser, []byte, bool, error) {
	if limit <= 0 || contentLength > limit {
		return body, nil, false, nil
	}
	replayBody, err := io.ReadAll(io.LimitReader(body, limit+1))
	if err != nil {
		if closeErr := body.Close(); closeErr != nil {
			return nil, nil, false, errors.Join(err, closeErr)
		}
		return nil, nil, false, err
	}
	if int64(len(replayBody)) > limit {
		return &multiReadCloser{
			Reader: io.MultiReader(bytes.NewReader(replayBody), body),
			Closer: body,
		}, nil, false, nil
	}
	if err := body.Close(); err != nil {
		return nil, nil, false, err
	}
	return io.NopCloser(bytes.NewReader(replayBody)), replayBody, true, nil
}

func responseRetryEligible(req *http.Request) bool {
	if req.ContentLength < 0 || isWebSocketUpgrade(req) {
		return false
	}
	contentType := strings.ToLower(strings.TrimSpace(strings.SplitN(req.Header.Get("Content-Type"), ";", 2)[0]))
	return !strings.HasPrefix(contentType, "application/grpc")
}

func (p *Proxy) completeResponseRetry(ctx context.Context, attemptID string, resp *http.Response, transportError, traceparent string, replayDuration, chargeDuration time.Duration) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 10*time.Second)
	defer cancel()
	if err := p.responseRetryHandler.Complete(ctx, attemptID, resp, transportError, traceparent, replayDuration, chargeDuration); err != nil {
		p.logger.Warn("response retry completion failed", slog.String("error", err.Error()))
	}
}

// isWebSocketUpgrade detects a WebSocket upgrade request. Connection is
// parsed as comma-separated tokens with an exact case-insensitive "upgrade"
// match so a value like "notupgrade" does not satisfy the check.
func isWebSocketUpgrade(r *http.Request) bool {
	return strings.EqualFold(r.Header.Get("Upgrade"), "websocket") &&
		headerHasToken(r.Header, "Connection", "upgrade")
}

// headerHasToken reports whether the named header contains an exact
// case-insensitive token (per RFC 7230 §3.2.6 comma-separated values).
func headerHasToken(h http.Header, name, token string) bool {
	for _, v := range h.Values(name) {
		for _, t := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(t), token) {
				return true
			}
		}
	}
	return false
}

// hopByHopHeaders are the headers consumed at the connection boundary per
// RFC 7230 §6.1, plus Proxy-Connection (a common non-standard variant).
// These must not be forwarded to the upstream.
var hopByHopHeaders = []string{
	"Connection",
	"Proxy-Connection",
	"Keep-Alive",
	"Proxy-Authenticate",
	"Proxy-Authorization",
	"Te",
	"Trailer",
	"Transfer-Encoding",
	"Upgrade",
}

// sanitizeUpstreamHeaders removes hop-by-hop headers and any header named
// by the client's Connection header before the request is forwarded
// upstream. Modeled after net/http/httputil.ReverseProxy.
func sanitizeUpstreamHeaders(h http.Header) {
	// Collect Connection-named tokens before deleting Connection itself.
	var connectionTokens []string
	for _, v := range h.Values("Connection") {
		for _, t := range strings.Split(v, ",") {
			t = strings.TrimSpace(t)
			if t != "" {
				connectionTokens = append(connectionTokens, t)
			}
		}
	}

	// Preserve TE: trailers for gRPC-over-HTTP/1.1 compatibility, matching
	// net/http/httputil.ReverseProxy.
	keepTrailers := headerHasToken(h, "Te", "trailers")

	for _, name := range hopByHopHeaders {
		h.Del(name)
	}
	for _, name := range connectionTokens {
		h.Del(name)
	}
	if keepTrailers {
		h.Set("Te", "trailers")
	}
}

// handleWebSocket hijacks the client connection and proxies raw bytes
// bidirectionally to the upstream WebSocket server.
func (p *Proxy) handleWebSocket(w http.ResponseWriter, r *http.Request, scheme, host string, result *transform.PipelineResult) {
	// Dial the upstream
	upstreamScheme := "ws"
	if scheme == "https" {
		upstreamScheme = "wss"
	}

	var upstreamConn net.Conn
	var err error

	upstreamHost := host
	if _, _, splitErr := net.SplitHostPort(host); splitErr != nil {
		if upstreamScheme == "wss" {
			upstreamHost = host + ":443"
		} else {
			upstreamHost = host + ":80"
		}
	}

	dialer := &net.Dialer{
		Timeout:  30 * time.Second,
		Resolver: p.resolver,
		Control:  p.guard.DialControl,
	}
	if upstreamScheme == "wss" {
		upstreamConn, err = tls.DialWithDialer(
			dialer,
			"tcp", upstreamHost,
			&tls.Config{MinVersion: tls.VersionTLS12},
		)
	} else {
		upstreamConn, err = dialer.DialContext(r.Context(), "tcp", upstreamHost)
	}
	if err != nil {
		p.logger.Error("websocket upstream dial failed",
			slog.String("host", host),
			slog.String("error", err.Error()),
		)
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}

	// Sanitize the inbound request headers before serializing the upgrade
	// upstream so client-supplied Proxy-Authorization, hop-by-hop headers,
	// and Connection-named tokens are not leaked. Re-set the upgrade
	// headers explicitly with the proxy's own values.
	sanitizeUpstreamHeaders(r.Header)
	r.Header.Set("Connection", "Upgrade")
	r.Header.Set("Upgrade", "websocket")

	// Write the rewritten HTTP upgrade request to upstream
	if writeErr := r.Write(upstreamConn); writeErr != nil {
		p.logger.Error("websocket upstream write failed", slog.String("error", writeErr.Error()))
		upstreamConn.Close()
		http.Error(w, "bad gateway", http.StatusBadGateway)
		return
	}

	// Hijack the client connection
	hj, ok := w.(http.Hijacker)
	if !ok {
		p.logger.Error("websocket hijack not supported")
		upstreamConn.Close()
		http.Error(w, "websocket not supported", http.StatusInternalServerError)
		return
	}
	clientConn, clientBuf, err := hj.Hijack()
	if err != nil {
		p.logger.Error("websocket hijack failed", slog.String("error", err.Error()))
		upstreamConn.Close()
		return
	}

	// Relay until either side closes or the proxy shuts down. The hijacked
	// bufio.Reader may hold bytes already read from the client, so wrap the
	// conn to drain it first.
	result.RequestBytes, result.ResponseBytes = proxyBidi(p.shutdownCtx, newPeekedConn(clientConn, clientBuf.Reader), upstreamConn, p.logger, "websocket")

	p.logger.Debug("websocket connection closed", slog.String("host", host))
}

// isSSE detects a Server-Sent Events response.
func isSSE(resp *http.Response) bool {
	ct := resp.Header.Get("Content-Type")
	return strings.HasPrefix(ct, "text/event-stream")
}

// streamSSE writes an SSE response with per-chunk flushing.
func (p *Proxy) streamSSE(w http.ResponseWriter, resp *http.Response, written *int64) error {
	copyHeaders(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)

	reader := &bodyReader{Reader: transform.RequireBufferedBody(resp.Body).StreamingReader(), written: written}

	flusher, ok := w.(http.Flusher)
	if !ok {
		if _, err := io.Copy(w, reader); err != nil {
			p.logger.Warn("SSE copy error", slog.String("error", err.Error()))
		}
		return reader.err
	}

	buf := make([]byte, 32*1024)
	for {
		n, readErr := reader.Read(buf)
		if n > 0 {
			if _, writeErr := w.Write(buf[:n]); writeErr != nil {
				p.logger.Warn("SSE write error", slog.String("error", writeErr.Error()))
				break
			}
			flusher.Flush()
		}
		if readErr != nil {
			if readErr != io.EOF {
				p.logger.Warn("SSE read error", slog.String("error", readErr.Error()))
			}
			break
		}
	}
	return reader.err
}

// Ren: fork change 14. It also counts what it reads into written, when set (fork change 18).
type bodyReader struct {
	io.Reader
	err     error
	written *int64
}

func (b *bodyReader) Read(p []byte) (int, error) {
	n, err := b.Reader.Read(p)
	if b.written != nil {
		*b.written += int64(n)
	}
	if err != nil && err != io.EOF && b.err == nil {
		b.err = err
	}
	return n, err
}

func (p *Proxy) writeResponse(w http.ResponseWriter, resp *http.Response) error {
	return p.writeResponseCounted(w, resp, nil)
}

// Ren: writeResponse that counts the body bytes it relays into written (fork change 18).
func (p *Proxy) writeResponseCounted(w http.ResponseWriter, resp *http.Response, written *int64) error {
	copyHeaders(w.Header(), resp.Header)
	// Forward upstream trailers (e.g. gRPC status) after the body.
	defer writeTrailers(w, resp)
	if buf, ok := resp.Body.(*transform.BufferedBody); ok {
		// If a transform buffered the response body, set Content-Length
		// from the buffered data. Otherwise preserve the upstream header
		// as-is so clients that require Content-Length (e.g. Docker)
		// work correctly.
		if n := buf.Len(); n >= 0 {
			w.Header().Set("Content-Length", strconv.FormatInt(int64(n), 10))
		}
		w.WriteHeader(resp.StatusCode)
		// Ren: a body of unknown length that no transform read may be a stream,
		// such as an RPC stream: flush each write, as httputil.ReverseProxy does,
		// so its small events reach the client at once (fork change 13).
		var out io.Writer = w
		if flusher, ok := w.(http.Flusher); ok && buf.Len() < 0 && resp.ContentLength == -1 {
			out = flushWriter{w, flusher}
		}
		reader := &bodyReader{Reader: buf.StreamingReader(), written: written}
		if _, err := io.Copy(out, reader); err != nil {
			p.logger.Warn("response body copy error", slog.String("error", err.Error()))
		}
		return reader.err
	} else {
		// Synthetic responses (e.g. reject) with plain bodies.
		w.WriteHeader(resp.StatusCode)
		if resp.Body != nil {
			if _, err := io.Copy(w, resp.Body); err != nil {
				p.logger.Warn("response body copy error", slog.String("error", err.Error()))
			}
		}
	}
	return nil
}

// Ren: flushWriter flushes after each write (fork change 13).
type flushWriter struct {
	io.Writer
	flusher http.Flusher
}

func (f flushWriter) Write(b []byte) (int, error) {
	n, err := f.Writer.Write(b)
	f.flusher.Flush()
	return n, err
}

// buildTransport creates the HTTP transport used for upstream requests.
// If resolver is non-nil, the transport's dialer uses it instead of the OS
// default — this prevents resolution loops when iron-proxy owns the system DNS.
// guard's DialControl is wired in so a hostname that resolves to a denied IP
// is rejected before the TCP connect.
// responseHeaderTimeout overrides the default 30-second
// ResponseHeaderTimeout when greater than zero; pass 0 to keep the default.
// proxyFunc, when non-nil, routes upstream requests through an upstream
// SOCKS5/HTTP CONNECT proxy; the dialer (and thus guard.DialControl) then
// applies to the proxy connection rather than the final target.
func buildTransport(resolver *net.Resolver, guard *dnsguard.Guard, responseHeaderTimeout time.Duration, proxyFunc func(*http.Request) (*url.URL, error)) *http.Transport {
	dialer := &net.Dialer{
		Timeout:   30 * time.Second,
		KeepAlive: 30 * time.Second,
		Resolver:  resolver,
		Control:   guard.DialControl,
	}
	if responseHeaderTimeout <= 0 {
		responseHeaderTimeout = config.DefaultUpstreamResponseHeaderTimeout
	}
	return &http.Transport{
		TLSClientConfig: &tls.Config{
			MinVersion: tls.VersionTLS12,
		},
		Proxy:       proxyFunc,
		DialContext: dialer.DialContext,
		// A custom DialContext disables net/http's automatic HTTP/2; opt back in
		// so gRPC upstreams negotiate h2 over the same (dnsguard-controlled) dialer.
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: responseHeaderTimeout,
	}
}

func (p *Proxy) doUpstream(req *http.Request) (*http.Response, error) {
	// Ren: fork change 19.
	if entry, ok := req.Context().Value(forwardedKey{}).(*forwarded); ok {
		return entry.roundTrip(p.transport, req)
	}
	return p.transport.RoundTrip(req)
}

// markIfClientCancel records a client-initiated cancellation on result and
// returns true; callers should then return without writing a 502. The wrapped
// errors.Is on err catches transforms that report context.Canceled without
// observing r.Context() directly.
func markIfClientCancel(r *http.Request, err error, result *transform.PipelineResult) bool {
	// Ren: the read deadline of an ended request cancels r's context too (fork change 19).
	if endedByEntry(err) || (!errors.Is(r.Context().Err(), context.Canceled) && !errors.Is(err, context.Canceled)) {
		return false
	}
	result.Action = transform.ActionContinue
	result.StatusCode = http.StatusOK
	result.ClientCanceled = true
	return true
}

// containsDotSegments reports whether p has any "." or ".." path segment.
func containsDotSegments(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		if seg == "." || seg == ".." {
			return true
		}
	}
	return false
}

func copyHeaders(dst, src http.Header) {
	for k, vs := range src {
		for _, v := range vs {
			dst.Add(k, v)
		}
	}
}

// writeTrailers forwards upstream response trailers (e.g. gRPC status) to the
// client after the body, via the TrailerPrefix convention.
func writeTrailers(w http.ResponseWriter, resp *http.Response) {
	for k, vs := range resp.Trailer {
		for _, v := range vs {
			w.Header().Add(http.TrailerPrefix+k, v)
		}
	}
}

// renLogin reads the proxy login of an HTTP proxy request (CONNECT or
// absolute form) and checks it with Ren. Without Ren it allows every request.
// On a missing or refused login it writes 407 and returns false.
func (p *Proxy) renLogin(w http.ResponseWriter, r *http.Request) (string, bool) {
	if p.ren == nil {
		return "", true
	}
	login, password, ok := parseProxyBasic(r.Header.Get("Proxy-Authorization"))
	if ok {
		if _, err := p.ren.Authenticate(r.Context(), login, password, r.RemoteAddr); err == nil {
			return login, true
		} else {
			p.logger.Info("ren refused a proxy login", slog.String("error", err.Error()))
		}
	}
	w.Header().Set("Proxy-Authenticate", `Basic realm="ren"`)
	w.Header().Set("Connection", "close")
	http.Error(w, "proxy login required", http.StatusProxyAuthRequired)
	return "", false
}

func parseProxyBasic(value string) (string, string, bool) {
	encoded, ok := strings.CutPrefix(value, "Basic ")
	if !ok {
		return "", "", false
	}
	decoded, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", "", false
	}
	return strings.Cut(string(decoded), ":")
}

// CloseTunnelListener stops taking new tunnels. Open tunnels keep running.
// It is safe to call more than once.
func (p *Proxy) CloseTunnelListener() {
	p.tunnelClose.Do(func() {
		close(p.tunnelDone)
		if p.tunnelListener != nil {
			_ = p.tunnelListener.Close() // the accept loop sees tunnelDone
		}
	})
}

// Ren: countingBody counts the bytes read from a request body (fork change 18).
type countingBody struct {
	io.ReadCloser
	n atomic.Int64
}

func (c *countingBody) Read(p []byte) (int, error) {
	n, err := c.ReadCloser.Read(p)
	c.n.Add(int64(n))
	return n, err
}
