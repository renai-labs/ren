package proxy

import (
	"context"
	"crypto/tls"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/transform"
)

// Ren: fork change 15. The login comes from E2B, outside the sandbox, or from a caller that
// cannot use a proxy; the target comes from the forwarder or from that caller.
const (
	loginHeader  = "X-Ren-Login"
	targetHeader = "X-Ren-Target"
)

// Ren: fork change 19.
var (
	errForwardSilent  = errors.New("no byte passed for too long")
	errForwardRetired = errors.New("the login of the request was retired")
	errForwardTarget  = errors.New("not an http or https URL of one plain host")
	// The host that is checked and dialed is the text of the header, so it needs no decoding.
	forwardHost = regexp.MustCompile(`^(?:[\w.-]+(?::\d+)?|\[[0-9A-Fa-f:.]+\](?::\d+)?)$`)
)

// forwardStuckWrite is how long an ended request may still write to its client.
const forwardStuckWrite = time.Second

// handleForward serves a request as a tunnelled request of the login to X-Ren-Target.
func (p *Proxy) handleForward(w http.ResponseWriter, r *http.Request) {
	// The client left, or the request before it on its connection was ended after its answer began:
	// a return without an answer would look like an empty 200.
	if r.Context().Err() != nil {
		panic(http.ErrAbortHandler)
	}
	logins := r.Header.Values(loginHeader)
	targets := r.Header.Values(targetHeader)
	r.Header.Del(loginHeader)
	r.Header.Del(targetHeader)
	// An HTTP/1.1 connection keeps the write deadline of the request before.
	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{}) // the server's writers all support it

	// The provider replaces the sandbox's header, so two values mean a provider bug.
	if len(logins) != 1 {
		p.writeResponse(w, ren.Deny("unknown_workload", ""))
		return
	}
	login, password, ok := strings.Cut(logins[0], ":")
	if !ok || login == "" || password == "" {
		p.writeResponse(w, ren.Deny("unknown_workload", ""))
		return
	}
	if _, err := p.ren.Authenticate(r.Context(), login, password, r.RemoteAddr); err != nil {
		p.logger.Info("ren refused a forward login", slog.String("remote_addr", r.RemoteAddr), slog.String("error", err.Error()))
		reason := "unknown_workload"
		switch {
		// Say that Ren is down, as a resolve does.
		case errors.Is(err, ren.ErrUnavailable):
			reason = "unavailable"
		case err.Error() == "generation_retired":
			reason = "generation_retired"
		}
		p.writeResponse(w, ren.Deny(reason, ""))
		return
	}

	target, port, err := parseForwardTarget(targets)
	if err != nil {
		p.logger.Info("refused a forward target", slog.String("remote_addr", r.RemoteAddr), slog.String("error", err.Error()))
		refused := ren.Deny("host_not_allowed", "")
		refused.StatusCode, refused.Status = http.StatusBadRequest, "400 Bad Request"
		p.writeResponse(w, refused)
		return
	}

	r.Host = target.Host
	r.URL = &url.URL{Path: target.Path, RawPath: target.RawPath, RawQuery: target.RawQuery}
	// handleHTTP takes the scheme and SNI from the TLS state: the target's here.
	r.TLS = nil
	if target.Scheme == "https" {
		r.TLS = &tls.ConnectionState{ServerName: target.Hostname()}
	}
	// The forwarder sends other requests to their targets; this one called the entry itself.
	if !ren.HasPlaceholder(r) {
		p.writeResponse(w, ren.Deny("no_placeholder", ""))
		return
	}
	tunnel := &transform.TunnelInfo{Target: net.JoinHostPort(target.Hostname(), port), ProxyLogin: login}
	// A WebSocket takes over the connection and has its own relay.
	if isWebSocketUpgrade(r) {
		p.handleHTTP(w, r, tunnel)
		return
	}

	entry := &forwarded{ResponseWriter: w, idle: p.forwardIdle, isHTTP1: r.ProtoMajor == 1, received: r.Body == http.NoBody}
	r = r.WithContext(context.WithValue(r.Context(), forwardedKey{}, entry))
	r.Body = &forwardedBody{ReadCloser: r.Body, entry: entry, isRequest: true}
	entry.upstream, entry.cancel = context.WithCancelCause(r.Context())
	defer entry.finish()
	entry.silence = time.AfterFunc(entry.idle, func() { entry.end(errForwardSilent) })
	defer p.ren.Track(login, entry)()
	p.handleHTTP(entry, r, tunnel)
}

// parseForwardTarget returns the one target and its port, or an error that does not hold the target's text.
func parseForwardTarget(targets []string) (*url.URL, string, error) {
	if len(targets) != 1 {
		return nil, "", errForwardTarget
	}
	target, err := url.Parse(targets[0])
	if err != nil || (target.Scheme != "https" && target.Scheme != "http") || target.User != nil ||
		!forwardHost.MatchString(target.Host) || containsDotSegments(target.Path) {
		return nil, "", errForwardTarget
	}
	port := target.Port()
	if port == "" {
		port = map[string]string{"https": "443", "http": "80"}[target.Scheme]
	}
	if number, err := strconv.ParseUint(port, 10, 16); err != nil || number == 0 {
		return nil, "", errForwardTarget
	}
	return target, port, nil
}

type forwardedKey struct{}

// forwarded is one request of the forward entry and the writer of its answer. It tells an answer
// of the target from one of the egress, and ends the request to the target when no byte passes or
// its login is retired (fork change 19).
type forwarded struct {
	http.ResponseWriter
	upstream context.Context
	cancel   context.CancelCauseFunc
	silence  *time.Timer
	idle     time.Duration
	isHTTP1  bool
	sent     atomic.Bool
	answered bool
	replaced bool

	mu sync.Mutex
	// received: the client's body is read to its end.
	received bool
	// over: the handler returned, and the server may have taken its writer back.
	over bool
}

func (f *forwarded) roundTrip(transport *http.Transport, req *http.Request) (*http.Response, error) {
	req = req.WithContext(httptrace.WithClientTrace(f.upstream, &httptrace.ClientTrace{
		// From here on the target may have got a part of the request.
		GotConn: func(httptrace.GotConnInfo) { f.sent.Store(true) },
	}))
	// The answer to a first try is thrown away when the proxy sends the request again.
	f.answered = false
	resp, err := transport.RoundTrip(req)
	if err != nil {
		return nil, f.reason(err)
	}
	f.passed()
	f.answered = true
	resp.Header.Del("X-Ren-Egress")
	resp.Header.Del("X-Ren-Sent")
	if resp.Body != http.NoBody {
		resp.Body = &forwardedBody{ReadCloser: resp.Body, entry: f}
	}
	return resp, nil
}

// passed starts the limit again.
func (f *forwarded) passed() {
	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.over {
		f.silence.Reset(f.idle)
	}
}

// end stops the request to the target. It also frees a read or a write that waits for the client.
func (f *forwarded) end(cause error) {
	f.cancel(cause)
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.over {
		return
	}
	client := http.NewResponseController(f.ResponseWriter)
	_ = client.SetWriteDeadline(time.Now().Add(forwardStuckWrite)) // as in handleForward
	// After the body, a read of the server waits for the next request.
	if !f.received {
		_ = client.SetReadDeadline(time.Unix(1, 0)) // as in handleForward
	}
}

func (f *forwarded) finish() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.over = true
	f.silence.Stop()
	f.cancel(nil)
}

// endedByEntry says that the egress ended the request, not its client.
func endedByEntry(err error) bool {
	return errors.Is(err, errForwardSilent) || errors.Is(err, errForwardRetired)
}

// Close ends the request when Ren retires its login.
func (f *forwarded) Close() error {
	f.end(errForwardRetired)
	return nil
}

// reason is why the egress ended the request, else err.
func (f *forwarded) reason(err error) error {
	if f.upstream.Err() != nil {
		return context.Cause(f.upstream)
	}
	return err
}

func (f *forwarded) WriteHeader(status int) {
	// The read deadline of end can cancel the context of the client's HTTP/1.1 connection, which the
	// server would use again. Over HTTP/2 this header would close the connection of other requests.
	if f.isHTTP1 && endedByEntry(context.Cause(f.upstream)) {
		f.Header().Set("Connection", "close")
	}
	if f.answered || f.Header().Get("X-Ren-Egress") != "" {
		f.ResponseWriter.WriteHeader(status)
		return
	}
	f.replaced = true
	failed := ren.UpstreamFailed(f.sent.Load())
	for name, values := range failed.Header {
		f.Header()[name] = values
	}
	f.ResponseWriter.WriteHeader(failed.StatusCode)
	_, _ = io.Copy(f.ResponseWriter, failed.Body) // the client may have gone
}

func (f *forwarded) Write(b []byte) (int, error) {
	if f.replaced {
		return len(b), nil
	}
	return f.ResponseWriter.Write(b)
}

func (f *forwarded) Flush() {
	_ = http.NewResponseController(f.ResponseWriter).Flush() // the next write reports a broken connection
}

// forwardedBody is a body in either direction; each byte that passes shows that the request is alive.
type forwardedBody struct {
	io.ReadCloser
	entry     *forwarded
	isRequest bool
}

func (b *forwardedBody) Read(p []byte) (int, error) {
	n, err := b.ReadCloser.Read(p)
	if n > 0 {
		b.entry.passed()
	}
	if err == io.EOF && b.isRequest {
		b.entry.mu.Lock()
		b.entry.received = true
		b.entry.mu.Unlock()
	}
	if err != nil && err != io.EOF {
		err = b.entry.reason(err)
	}
	return n, err
}
