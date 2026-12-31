package proxy

import (
	"bufio"
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/base64"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ironsh/iron-proxy/internal/dnsguard"
	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/transform"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// Ren: fork changes 15 and 19.

const (
	forwardLogin = "ren-a:login-password"
	forwardKey   = "sk_live_real_value"
)

type lockedBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *lockedBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *lockedBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

type forwardEntry struct {
	proxy       *Proxy
	ren         *ren.Client
	target      *httptest.Server
	connections atomic.Int32
	audits      chan transform.PipelineResult
	logs        *lockedBuffer
	url         string
	roots       *x509.CertPool
}

func forwardCertificate(t *testing.T) (certFile, keyFile string) {
	t.Helper()
	dir := t.TempDir()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "egress"},
		IPAddresses:           []net.IP{net.IPv4(127, 0, 0, 1)},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	require.NoError(t, err)
	keyDER, err := x509.MarshalECPrivateKey(key)
	require.NoError(t, err)
	certFile, keyFile = filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem")
	require.NoError(t, os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600))
	require.NoError(t, os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600))
	return certFile, keyFile
}

// answerAsRen is Ren's side of the hook: one good login, one retired one, and one credential.
func answerAsRen(w http.ResponseWriter, r *http.Request) {
	var asked struct {
		Proof struct{ Username, Password string }
	}
	_ = json.NewDecoder(r.Body).Decode(&asked) // a bad body is an unknown login
	var reply any = map[string]any{"ok": false, "reason": "unknown_workload"}
	switch {
	case r.URL.Path == "/egress/v1/resolve":
		reply = ren.Reply{Allow: true, Workload: "brain:brn_1:1", TTL: 30, Labels: []string{"KEY"}, Inject: []ren.Op{
			{Op: "replace", Placeholder: "ren:KEY", Value: forwardKey, In: []string{"header", "query"}},
		}}
	case asked.Proof.Username+":"+asked.Proof.Password == forwardLogin:
		reply = map[string]any{"ok": true, "workload": "brain:brn_1:1"}
	case asked.Proof.Username == "ren-retired":
		reply = map[string]any{"ok": false, "reason": "generation_retired"}
	}
	_ = json.NewEncoder(w).Encode(reply) // the egress reports a hook that does not answer
}

func startForwardEntry(t *testing.T, target http.HandlerFunc, change func(*Options)) *forwardEntry {
	t.Helper()
	certFile, keyFile := forwardCertificate(t)
	cert, err := tls.LoadX509KeyPair(certFile, keyFile)
	require.NoError(t, err)
	entry := &forwardEntry{audits: make(chan transform.PipelineResult, 8), logs: &lockedBuffer{}, roots: x509.NewCertPool()}
	entry.roots.AddCert(cert.Leaf)
	logger := slog.New(slog.NewTextHandler(entry.logs, &slog.HandlerOptions{Level: slog.LevelDebug}))

	hook := httptest.NewUnstartedServer(http.HandlerFunc(answerAsRen))
	hook.TLS = &tls.Config{Certificates: []tls.Certificate{cert}}
	hook.StartTLS()
	t.Cleanup(hook.Close)
	entry.ren, err = ren.New(ren.Config{Hook: hook.URL, CACert: certFile, Cert: certFile, Key: keyFile, ControlListen: "127.0.0.1:0"}, logger)
	require.NoError(t, err)

	entry.target = httptest.NewUnstartedServer(target)
	entry.target.EnableHTTP2 = true
	entry.target.Config.ErrorLog = slog.NewLogLogger(slog.DiscardHandler, slog.LevelError)
	entry.target.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			entry.connections.Add(1)
		}
	}
	entry.target.StartTLS()
	t.Cleanup(entry.target.Close)

	audit := transform.NewAuditLogger(logger)
	pipeline := transform.NewPipeline(nil, transform.BodyLimits{}, logger)
	pipeline.SetAuditFunc(func(result *transform.PipelineResult) {
		audit(result)
		entry.audits <- *result
	})
	opts := Options{
		HTTPAddr:    "127.0.0.1:0",
		ForwardAddr: "127.0.0.1:0",
		ForwardTLS:  &tls.Config{Certificates: []tls.Certificate{cert}},
		Pipeline:    transform.NewPipelineHolder(pipeline),
		Logger:      logger,
		Ren:         entry.ren,
	}
	if change != nil {
		change(&opts)
	}
	entry.proxy = New(opts)
	entry.proxy.transport.TLSClientConfig.RootCAs = x509.NewCertPool()
	entry.proxy.transport.TLSClientConfig.RootCAs.AddCert(entry.target.Certificate())
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	entry.url = "https://" + ln.Addr().String()
	go func() { _ = entry.proxy.forwardServer.ServeTLS(ln, "", "") }() // ends when the test closes the server
	t.Cleanup(func() { _ = entry.proxy.forwardServer.Close() })
	return entry
}

func (e *forwardEntry) request(t *testing.T, ctx context.Context, method, target string, body io.Reader) *http.Request {
	t.Helper()
	req, err := http.NewRequestWithContext(ctx, method, e.url+"/ignored", body)
	require.NoError(t, err)
	req.Header.Set("X-Ren-Login", forwardLogin)
	req.Header.Set("X-Ren-Target", target)
	req.Header.Set("Authorization", "Bearer ren:KEY")
	return req
}

func (e *forwardEntry) clientFor(t *testing.T, http2 bool) *http.Client {
	t.Helper()
	transport := &http.Transport{TLSClientConfig: &tls.Config{RootCAs: e.roots}, ForceAttemptHTTP2: http2}
	t.Cleanup(transport.CloseIdleConnections)
	return &http.Client{
		Transport:     transport,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}

type forwardAnswer struct {
	status int
	header http.Header
	body   string
}

func (e *forwardEntry) send(t *testing.T, req *http.Request) forwardAnswer {
	t.Helper()
	resp, err := e.clientFor(t, true).Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	return forwardAnswer{resp.StatusCode, resp.Header, string(body)}
}

func eachProtocol(t *testing.T, run func(t *testing.T, http2 bool)) {
	t.Run("HTTP/1.1", func(t *testing.T) { run(t, false) })
	t.Run("HTTP/2", func(t *testing.T) { run(t, true) })
}

func waitFor[T any](t *testing.T, events <-chan T, what string) T {
	t.Helper()
	select {
	case event := <-events:
		return event
	case <-time.After(5 * time.Second):
		t.Fatal(what)
		panic("unreachable")
	}
}

func TestForwardEntry_RenUnavailable(t *testing.T) {
	entry := startForwardEntry(t, func(http.ResponseWriter, *http.Request) {}, nil)
	certFile, keyFile := forwardCertificate(t)
	// Nothing answers at the hook's address.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	require.NoError(t, ln.Close())
	entry.proxy.ren, err = ren.New(ren.Config{Hook: "https://" + ln.Addr().String(), CACert: certFile, Cert: certFile, Key: keyFile, ControlListen: "127.0.0.1:0"}, testLogger())
	require.NoError(t, err)

	got := entry.send(t, entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.Equal(t, http.StatusForbidden, got.status)
	require.Equal(t, "unavailable", got.header.Get("X-Ren-Egress"))
	require.JSONEq(t, `{"error":"ren_unavailable"}`, got.body)
	require.Zero(t, entry.connections.Load())
}

func TestForwardEntry_SendsTheRequestAsAProxiedOne(t *testing.T) {
	type received struct {
		host, method, uri, body string
		header                  http.Header
	}
	seen := make(chan received, 1)
	entry := startForwardEntry(t, func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body) // a short body fails the comparison below
		seen <- received{r.Host, r.Method, r.RequestURI, string(body), r.Header.Clone()}
		w.Header().Set("X-Ren-Egress", "unknown_workload")
		w.Header().Set("X-Ren-Sent", "false")
		w.Header().Set("Location", "https://elsewhere.test/?key="+forwardKey)
		w.WriteHeader(http.StatusFound)
		_, _ = io.WriteString(w, "you sent "+r.Header.Get("Authorization")) // as above
	}, nil)

	req := entry.request(t, t.Context(), http.MethodPost, entry.target.URL+"/v1/a%2Fb?key=ren:KEY", strings.NewReader("ren:KEY stays"))
	req.Header.Set("X-Ren-Session", "ses_1")
	got := entry.send(t, req)

	upstream := <-seen
	require.Equal(t, entry.target.Listener.Addr().String(), upstream.host)
	require.Equal(t, http.MethodPost, upstream.method)
	require.Equal(t, "/v1/a%2Fb?key="+forwardKey, upstream.uri)
	require.Equal(t, "Bearer "+forwardKey, upstream.header.Get("Authorization"))
	require.Equal(t, "ren:KEY stays", upstream.body)
	for name := range upstream.header {
		require.NotContains(t, name, "X-Ren-")
	}

	require.Equal(t, http.StatusFound, got.status, "a redirect goes back to the caller")
	require.Equal(t, "https://elsewhere.test/?key=ren:KEY", got.header.Get("Location"))
	require.Equal(t, "you sent Bearer ren:KEY", got.body)
	require.NotContains(t, got.header, "X-Ren-Egress", "a target cannot answer as the egress")
	require.NotContains(t, got.header, "X-Ren-Sent")

	audit := nextAudit(t, entry.audits)
	require.Equal(t, entry.target.Listener.Addr().String(), audit.Host)
	require.Equal(t, "/v1/a/b", audit.Path)
	require.Equal(t, audit.Host, audit.Tunnel.Target)
	require.Equal(t, http.StatusFound, audit.StatusCode)
	require.Contains(t, entry.logs.String(), "audit.host="+audit.Host)
	require.NotContains(t, entry.logs.String(), forwardKey)
	require.NotContains(t, entry.logs.String(), "login-password")
}

func TestForwardEntry_RefusesBeforeAnyConnection(t *testing.T) {
	entry := startForwardEntry(t, func(http.ResponseWriter, *http.Request) {}, nil)
	target := entry.target.URL + "/v1"
	host := entry.target.Listener.Addr().String()
	_, port, err := net.SplitHostPort(host)
	require.NoError(t, err)
	cases := []struct {
		name    string
		logins  []string
		targets []string
		plain   bool
		status  int
		reason  string
	}{
		{name: "no login", targets: []string{target}, status: 403, reason: "unknown_workload"},
		{name: "a wrong password", logins: []string{"ren-a:wrong"}, targets: []string{target}, status: 403, reason: "unknown_workload"},
		{name: "a retired login", logins: []string{"ren-retired:p"}, targets: []string{target}, status: 403, reason: "generation_retired"},
		{name: "a login without a password", logins: []string{"ren-a"}, targets: []string{target}, status: 403, reason: "unknown_workload"},
		{name: "two logins", logins: []string{forwardLogin, forwardLogin}, targets: []string{target}, status: 403, reason: "unknown_workload"},
		{name: "a bad login and a bad target", logins: []string{"ren-a:wrong"}, targets: []string{"ftp://x"}, status: 403, reason: "unknown_workload"},
		{name: "no placeholder", logins: []string{forwardLogin}, targets: []string{target}, plain: true, status: 403, reason: "no_placeholder"},
		{name: "no target", logins: []string{forwardLogin}, status: 400, reason: "host_not_allowed"},
		{name: "two targets", logins: []string{forwardLogin}, targets: []string{target, target}, status: 400, reason: "host_not_allowed"},
		{name: "another scheme", logins: []string{forwardLogin}, targets: []string{"ftp://" + host}, status: 400, reason: "host_not_allowed"},
		{name: "no scheme", logins: []string{forwardLogin}, targets: []string{host + "/v1"}, status: 400, reason: "host_not_allowed"},
		{name: "no host", logins: []string{forwardLogin}, targets: []string{"https:///v1"}, status: 400, reason: "host_not_allowed"},
		{name: "user info", logins: []string{forwardLogin}, targets: []string{"https://api.stripe.com@" + host}, status: 400, reason: "host_not_allowed"},
		{name: "a backslash before the host", logins: []string{forwardLogin}, targets: []string{`https://api.stripe.com\@` + host}, status: 400, reason: "host_not_allowed"},
		{name: "a percent-encoded host", logins: []string{forwardLogin}, targets: []string{"https://127%2E0.0.1:" + port}, status: 400, reason: "host_not_allowed"},
		{name: "a host that is not ASCII", logins: []string{forwardLogin}, targets: []string{"https://127。0。0。1:" + port}, status: 400, reason: "host_not_allowed"},
		{name: "another percent-encoded host", logins: []string{forwardLogin}, targets: []string{"https://[::1%25lo0]:" + port}, status: 400, reason: "host_not_allowed"},
		{name: "a port out of range", logins: []string{forwardLogin}, targets: []string{"https://127.0.0.1:65536"}, status: 400, reason: "host_not_allowed"},
		{name: "a port without a number", logins: []string{forwardLogin}, targets: []string{"https://127.0.0.1:"}, status: 400, reason: "host_not_allowed"},
		{name: "dot segments", logins: []string{forwardLogin}, targets: []string{target + "/%2e%2e/admin"}, status: 400, reason: "host_not_allowed"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := entry.request(t, t.Context(), http.MethodGet, "", nil)
			req.Header["X-Ren-Login"] = tc.logins
			req.Header["X-Ren-Target"] = tc.targets
			if tc.plain {
				req.Header.Del("Authorization")
			}
			got := entry.send(t, req)
			require.Equal(t, tc.status, got.status)
			require.Equal(t, tc.reason, got.header.Get("X-Ren-Egress"))
			require.JSONEq(t, `{"error":"ren_`+tc.reason+`"}`, got.body)
			require.Zero(t, entry.connections.Load())
		})
	}
	require.NotContains(t, entry.logs.String(), "login-password")
}

func TestForwardTarget_TakesAnAddressWithAndWithoutAPort(t *testing.T) {
	cases := []struct{ target, port string }{
		{"https://api.example.com/v1", "443"},
		{"http://api.example.com/v1", "80"},
		{"https://api.example.com:8443/v1", "8443"},
		{"https://[2001:db8::1]/v1", "443"},
		{"http://[2001:db8::1]/v1", "80"},
		{"https://[2001:db8::1]:8443/v1", "8443"},
	}
	for _, tc := range cases {
		t.Run(tc.target, func(t *testing.T) {
			_, port, err := parseForwardTarget([]string{tc.target})
			require.NoError(t, err)
			require.Equal(t, tc.port, port)
			// The host checks let it through, so the request gets to the connection, which the guard refuses.
			guard, err := dnsguard.New([]string{"0.0.0.0/0", "::/0"})
			require.NoError(t, err)
			entry := startForwardEntry(t, nil, func(o *Options) { o.Guard = guard })
			if strings.Contains(tc.target, "[") {
				got := entry.send(t, entry.request(t, t.Context(), http.MethodGet, tc.target, nil))
				require.Equal(t, "upstream_failed", got.header.Get("X-Ren-Egress"))
			}
		})
	}
}

func TestForwardEntry_SaysThatASecondTryGotNoAnswer(t *testing.T) {
	authorizer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/complete" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		_, _ = io.WriteString(w, `{"retry":true,"attempt_id":"8ace71a1-4e12-47e5-9df4-f2f660db6a82","headers":{"X-Retry-Token":"retry-token"}}`) // the egress reports an authorizer that does not answer
	}))
	t.Cleanup(authorizer.Close)
	var calls atomic.Int32
	entry := startForwardEntry(t, func(w http.ResponseWriter, _ *http.Request) {
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusPaymentRequired)
			return
		}
		panic(http.ErrAbortHandler)
	}, func(o *Options) {
		o.ResponseRetryHandler = newResponseRetryTestProxy(t, authorizer, http.StatusPaymentRequired, nil, 1<<20).responseRetryHandler
		o.Pipeline = transform.NewPipelineHolder(transform.NewPipeline(nil, transform.BodyLimits{MaxRequestBodyBytes: 1 << 20, MaxResponseBodyBytes: 1 << 20}, testLogger()))
	})
	got := entry.send(t, entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.Equal(t, int32(2), calls.Load())
	require.Equal(t, http.StatusBadGateway, got.status)
	require.Equal(t, "upstream_failed", got.header.Get("X-Ren-Egress"))
	require.Equal(t, "true", got.header.Get("X-Ren-Sent"))
}

func TestForwardEntry_SaysWhetherAFailedRequestWasSent(t *testing.T) {
	hangUp := func(w http.ResponseWriter, _ *http.Request) { panic(http.ErrAbortHandler) }
	closed, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	require.NoError(t, closed.Close())
	guard, err := dnsguard.New(dnsguard.DefaultDenyCIDRs)
	require.NoError(t, err)
	cases := []struct {
		name        string
		target      func(*forwardEntry) string
		change      func(*Options)
		sent        string
		connections int32
	}{
		{name: "nothing listens", target: func(*forwardEntry) string { return "https://" + closed.Addr().String() }, sent: "false"},
		{name: "the certificate is for another host", target: func(e *forwardEntry) string {
			return strings.Replace(e.target.URL, "127.0.0.1", "localhost", 1)
		}, sent: "false", connections: 1},
		{name: "a denied address", target: func(e *forwardEntry) string { return e.target.URL }, change: func(o *Options) { o.Guard = guard }, sent: "false"},
		{name: "a name of a denied address", target: func(e *forwardEntry) string {
			return strings.Replace(e.target.URL, "127.0.0.1", "localhost", 1)
		}, change: func(o *Options) { o.Guard = guard }, sent: "false"},
		{name: "the target hangs up", target: func(e *forwardEntry) string { return e.target.URL }, sent: "true", connections: 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			entry := startForwardEntry(t, hangUp, tc.change)
			got := entry.send(t, entry.request(t, t.Context(), http.MethodPost, tc.target(entry), strings.NewReader("{}")))
			require.Equal(t, http.StatusBadGateway, got.status)
			require.Equal(t, "upstream_failed", got.header.Get("X-Ren-Egress"))
			require.Equal(t, tc.sent, got.header.Get("X-Ren-Sent"))
			require.JSONEq(t, `{"error":"ren_upstream_failed"}`, got.body)
			require.Equal(t, tc.connections, entry.connections.Load())
			audit := nextAudit(t, entry.audits)
			require.Equal(t, http.StatusBadGateway, audit.StatusCode)
			require.Error(t, audit.Err)
			require.NotContains(t, entry.logs.String(), forwardKey)
		})
	}
}

func TestForwardEntry_PassesOnATargetsOwn502(t *testing.T) {
	entry := startForwardEntry(t, func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "the target's words", http.StatusBadGateway)
	}, nil)
	got := entry.send(t, entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.Equal(t, http.StatusBadGateway, got.status)
	require.Equal(t, "the target's words\n", got.body)
	require.NotContains(t, got.header, "X-Ren-Egress")
}

func TestForwardEntry_StreamsBothWays(t *testing.T) {
	eachProtocol(t, func(t *testing.T, http2 bool) {
		const idle = time.Second
		received, taken := make(chan string), make(chan struct{}, 1)
		entry := startForwardEntry(t, func(w http.ResponseWriter, r *http.Request) {
			reader := bufio.NewReader(r.Body)
			for {
				line, err := reader.ReadString('\n')
				if err != nil {
					break
				}
				select {
				case received <- line:
				case <-r.Context().Done():
					return
				}
			}
			w.Header().Set("Content-Type", "text/event-stream")
			for i := range 4 {
				_, _ = fmt.Fprintf(w, "data: %d\n\n", i) // the client reports a lost event
				w.(http.Flusher).Flush()
				select {
				case <-taken:
				case <-r.Context().Done():
					return
				}
			}
		}, nil)
		entry.proxy.forwardIdle = idle
		body, upload := io.Pipe()
		answered := make(chan *http.Response, 1)
		started := time.Now()
		go func() {
			resp, err := entry.clientFor(t, http2).Do(entry.request(t, context.Background(), http.MethodPost, entry.target.URL, body))
			if err == nil {
				answered <- resp
			}
			close(answered)
		}()
		// Each step waits for the one before it, so a buffered stream would stop here.
		pause := time.NewTicker(idle * 3 / 10)
		defer pause.Stop()
		for i := range 4 {
			_, err := fmt.Fprintf(upload, "chunk %d\n", i)
			require.NoError(t, err)
			require.Equal(t, fmt.Sprintf("chunk %d\n", i), waitFor(t, received, "the target did not get the chunk"))
			<-pause.C
		}
		require.NoError(t, upload.Close())
		resp := waitFor(t, answered, "no answer")
		require.NotNil(t, resp)
		defer resp.Body.Close()
		events := bufio.NewReader(resp.Body)
		for i := range 4 {
			line, err := events.ReadString('\n')
			require.NoError(t, err)
			require.Equal(t, fmt.Sprintf("data: %d\n", i), line)
			_, err = events.ReadString('\n')
			require.NoError(t, err)
			<-pause.C
			taken <- struct{}{}
		}
		_, err := events.ReadString('\n')
		require.ErrorIs(t, err, io.EOF)
		require.Greater(t, time.Since(started), idle, "only silence is limited, not the stream")
	})
}

// openStream reads the first event of a target that then stays silent until its caller leaves.
func openStream(t *testing.T, http2 bool, change func(*forwardEntry)) (entry *forwardEntry, events *bufio.Reader, leave func(), left chan struct{}) {
	t.Helper()
	left = make(chan struct{})
	entry = startForwardEntry(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "data: first\n") // the client reports a lost event
		w.(http.Flusher).Flush()
		<-r.Context().Done()
		close(left)
	}, nil)
	if change != nil {
		change(entry)
	}
	ctx, cancel := context.WithCancel(t.Context())
	t.Cleanup(cancel)
	resp, err := entry.clientFor(t, http2).Do(entry.request(t, ctx, http.MethodGet, entry.target.URL, nil))
	require.NoError(t, err)
	t.Cleanup(func() { _ = resp.Body.Close() })
	events = bufio.NewReader(resp.Body)
	line, err := events.ReadString('\n')
	require.NoError(t, err)
	require.Equal(t, "data: first\n", line)
	return entry, events, cancel, left
}

func requireBroken(t *testing.T, events *bufio.Reader) {
	t.Helper()
	_, err := events.ReadString('\n')
	require.Error(t, err)
	require.NotErrorIs(t, err, io.EOF, "a cut stream never looks whole")
}

func TestForwardEntry_AClientThatLeavesEndsTheRequestToTheTarget(t *testing.T) {
	eachProtocol(t, func(t *testing.T, http2 bool) {
		entry, _, leave, left := openStream(t, http2, nil)
		leave()
		waitFor(t, left, "the target still has the request")
		require.True(t, nextAudit(t, entry.audits).ClientCanceled)
	})
}

func TestForwardEntry_ASilentTargetEnds(t *testing.T) {
	eachProtocol(t, func(t *testing.T, http2 bool) {
		entry, events, _, left := openStream(t, http2, func(e *forwardEntry) { e.proxy.forwardIdle = 200 * time.Millisecond })
		requireBroken(t, events)
		waitFor(t, left, "the target still has the request")
		require.ErrorIs(t, nextAudit(t, entry.audits).Err, errForwardSilent)
	})
}

func TestForwardEntry_ATargetThatNeverAnswersEnds(t *testing.T) {
	entry := startForwardEntry(t, func(_ http.ResponseWriter, r *http.Request) { <-r.Context().Done() }, nil)
	entry.proxy.forwardIdle = 200 * time.Millisecond
	got := entry.send(t, entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.Equal(t, http.StatusBadGateway, got.status)
	require.Equal(t, "upstream_failed", got.header.Get("X-Ren-Egress"))
	require.Equal(t, "true", got.header.Get("X-Ren-Sent"))
	require.ErrorIs(t, nextAudit(t, entry.audits).Err, errForwardSilent)
}

func TestForwardEntry_AClientThatTakesNoByteEnds(t *testing.T) {
	entry := startForwardEntry(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for {
			if _, err := w.Write(make([]byte, 64*1024)); err != nil {
				return
			}
		}
	}, nil)
	entry.proxy.forwardIdle = 200 * time.Millisecond
	resp, err := entry.clientFor(t, true).Do(entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.NoError(t, err)
	defer resp.Body.Close()
	require.ErrorIs(t, nextAudit(t, entry.audits).Err, errForwardSilent)
}

func TestForwardEntry_AnUploadThatStopsEnds(t *testing.T) {
	ends := []struct {
		name  string
		after func(*forwardEntry)
		want  error
	}{
		{"silent", func(*forwardEntry) {}, errForwardSilent},
		{"retired", func(e *forwardEntry) { e.ren.Invalidate(ren.Selector{Login: "ren-a"}) }, errForwardRetired},
	}
	eachProtocol(t, func(t *testing.T, http2 bool) {
		for _, targetHTTP2 := range []bool{false, true} {
			for _, end := range ends {
				t.Run(fmt.Sprintf("target HTTP/2 %t/%s", targetHTTP2, end.name), func(t *testing.T) {
					t.Parallel()
					started := make(chan struct{})
					entry := startForwardEntry(t, func(_ http.ResponseWriter, r *http.Request) {
						_, _ = io.ReadFull(r.Body, make([]byte, 5)) // the test waits for the signal below
						close(started)
						_, _ = io.Copy(io.Discard, r.Body) // ends when the egress leaves
					}, nil)
					entry.proxy.transport.ForceAttemptHTTP2 = targetHTTP2
					if end.want == errForwardSilent {
						entry.proxy.forwardIdle = 1500 * time.Millisecond
					}
					body, upload := io.Pipe()
					defer upload.Close()
					ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
					defer cancel()
					go func() {
						_, _ = io.WriteString(upload, "12345") // the target waits for it
						<-started
						end.after(entry)
					}()
					resp, err := entry.clientFor(t, http2).Do(entry.request(t, ctx, http.MethodPost, entry.target.URL, body))
					require.NoError(t, err)
					defer resp.Body.Close()
					require.Equal(t, http.StatusBadGateway, resp.StatusCode)
					require.Equal(t, "upstream_failed", resp.Header.Get("X-Ren-Egress"))
					require.Equal(t, "true", resp.Header.Get("X-Ren-Sent"))
					audit := nextAudit(t, entry.audits)
					require.ErrorIs(t, audit.Err, end.want)
					require.False(t, audit.ClientCanceled)
				})
			}
		}
	})
}

// slowBody ends after a wait, so its end meets the end of the request.
type slowBody struct {
	wait time.Duration
	sent bool
}

func (b *slowBody) Read(p []byte) (int, error) {
	if b.sent {
		time.Sleep(b.wait)
		return 0, io.EOF
	}
	b.sent = true
	return copy(p, "12345"), nil
}

func TestForwardEntry_ManyRequestsThatFinishAtTheLimit(t *testing.T) {
	eachProtocol(t, func(t *testing.T, http2 bool) {
		const idle = 20 * time.Millisecond
		const workers = 32
		entry := startForwardEntry(t, func(w http.ResponseWriter, r *http.Request) {
			_, _ = io.Copy(io.Discard, r.Body) // only the time of the answer matters
			w.Header().Set("X-Target", "answered")
		}, nil)
		entry.proxy.forwardIdle = idle
		done := make(chan struct{})
		defer close(done)
		go func() {
			for {
				select {
				case <-entry.audits:
				case <-done:
					return
				}
			}
		}()
		client := entry.clientFor(t, http2)
		client.Transport.(*http.Transport).MaxConnsPerHost = workers
		client.Transport.(*http.Transport).MaxIdleConnsPerHost = workers
		var unmarked atomic.Int32
		var running sync.WaitGroup
		for worker := range workers {
			running.Go(func() {
				for round := range 60 {
					wait := idle + time.Duration((worker*7+round)%9-4)*250*time.Microsecond
					stuck := fmt.Errorf("worker %d, request %d: no whole answer in 20 s", worker, round)
					ctx, cancel := context.WithTimeoutCause(t.Context(), 20*time.Second, stuck)
					resp, err := client.Do(entry.request(t, ctx, http.MethodPost, entry.target.URL, &slowBody{wait: wait}))
					if err != nil {
						// A refused connection is no false answer.
						assert.NotErrorIs(t, context.Cause(ctx), stuck)
						cancel()
						continue
					}
					if resp.StatusCode == http.StatusOK && resp.Header.Get("X-Target") == "" {
						unmarked.Add(1)
					}
					_, _ = io.Copy(io.Discard, resp.Body) // so that the connection is used again
					_ = resp.Body.Close()                 // as above
					assert.NotErrorIs(t, context.Cause(ctx), stuck)
					cancel()
					if worker == 0 && round%10 == 9 {
						entry.ren.Invalidate(ren.Selector{Login: "ren-a"})
					}
				}
			})
		}
		running.Wait()
		require.Zero(t, unmarked.Load(), "an answer of 200 that no target sent")
	})
}

func TestForwardEntry_AnInvalidatedWorkloadKeepsItsOpenRequests(t *testing.T) {
	more := make(chan struct{})
	entry := startForwardEntry(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for range 2 {
			_, _ = io.WriteString(w, "data: event\n") // the client reports a lost event
			w.(http.Flusher).Flush()
			select {
			case <-more:
			case <-r.Context().Done():
				return
			}
		}
	}, nil)
	resp, err := entry.clientFor(t, true).Do(entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil))
	require.NoError(t, err)
	defer resp.Body.Close()
	events := bufio.NewReader(resp.Body)
	_, err = events.ReadString('\n')
	require.NoError(t, err)
	entry.ren.Invalidate(ren.Selector{Workload: "brain:brn_1:"})
	more <- struct{}{}
	_, err = events.ReadString('\n')
	require.NoError(t, err)
	close(more)
	_, err = events.ReadString('\n')
	require.ErrorIs(t, err, io.EOF)
}

func TestForwardEntry_ARetiredLoginEndsItsOpenRequests(t *testing.T) {
	eachProtocol(t, func(t *testing.T, http2 bool) {
		entry, events, _, left := openStream(t, http2, nil)
		entry.ren.Invalidate(ren.Selector{Login: "ren-b"})
		entry.ren.Invalidate(ren.Selector{Login: "ren-a"})
		requireBroken(t, events)
		waitFor(t, left, "the target still has the request")
		require.ErrorIs(t, nextAudit(t, entry.audits).Err, errForwardRetired)
	})
}

func TestForwardEntry_ServesDuringADrain(t *testing.T) {
	entry, events, leave, _ := openStream(t, true, nil)
	entry.proxy.CloseTunnelListener()
	ended := make(chan struct{})
	go func() {
		entry.ren.Drain(context.Background())
		close(ended)
	}()
	require.Equal(t, "no_placeholder", func() string {
		req := entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil)
		req.Header.Del("Authorization")
		return entry.send(t, req).header.Get("X-Ren-Egress")
	}())
	select {
	case <-ended:
		t.Fatal("the drain did not wait for the open request")
	default:
	}
	leave()
	_, err := events.ReadString('\n')
	require.ErrorIs(t, err, context.Canceled, "the stream was open until its client left")
	waitFor(t, ended, "the drain did not end")
}

func TestForwardEntry_FindsAPlaceholderInABasicLogin(t *testing.T) {
	seen := make(chan string, 1)
	entry := startForwardEntry(t, func(_ http.ResponseWriter, r *http.Request) { seen <- r.Header.Get("Authorization") }, nil)
	req := entry.request(t, t.Context(), http.MethodGet, entry.target.URL, nil)
	req.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte("x:ren:KEY")))
	require.Equal(t, http.StatusOK, entry.send(t, req).status)
	require.Equal(t, "Basic "+base64.StdEncoding.EncodeToString([]byte("x:"+forwardKey)), <-seen)
}
