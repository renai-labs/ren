package forward

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ironsh/iron-proxy/internal/certcache"
	"github.com/stretchr/testify/require"
)

// world is a forwarder between a program and two servers: the target the
// program dials and the egress's forward entry.
type world struct {
	addr     string
	target   *httptest.Server
	egress   *httptest.Server
	toTarget chan *http.Request
	toEgress chan *http.Request
	program  *http.Client
	pool     *x509.CertPool
	hosts    string
	events   string
	logs     *logs
	f        *Forwarder
	clock    *fakeClock
	dialed   atomic.Value
	// egressConns counts the connections the egress accepted.
	egressConns atomic.Int32
}

// fakeClock moves the wall clock away from the monotonic one, as a resume
// does.
type fakeClock struct {
	mu    sync.Mutex
	ahead time.Duration
}

func (c *fakeClock) jump(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.ahead += d
}

func (c *fakeClock) wall() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return time.Now().Round(0).Add(c.ahead)
}

// logs keeps the forwarder's log lines; the forwarder writes from its own
// goroutines.
type logs struct {
	mu  sync.Mutex
	buf strings.Builder
}

func (l *logs) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *logs) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

func newCA(t *testing.T) (*x509.Certificate, *ecdsa.PrivateKey) {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "sandbox forwarder ca"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		KeyUsage:              x509.KeyUsageCertSign,
		BasicConstraintsValid: true,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	require.NoError(t, err)
	cert, err := x509.ParseCertificate(der)
	require.NoError(t, err)
	return cert, key
}

func recorder(seen chan *http.Request, answer http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body) // a short read fails the body assertions
		r.Body = io.NopCloser(strings.NewReader(string(body)))
		seen <- r
		if answer != nil {
			answer(w, r)
			return
		}
		_, _ = w.Write([]byte("from " + r.Host)) // the test reads the answer
	}
}

// newWorld starts the servers and the forwarder. Each connection to the
// forwarder was going to dialed, as SO_ORIGINAL_DST would say. The decrypt
// list names example.com, the name in httptest's certificate, and the
// target's port.
func newWorld(t *testing.T, targetAnswer http.HandlerFunc) *world {
	t.Helper()
	w := &world{toTarget: make(chan *http.Request, 10), toEgress: make(chan *http.Request, 10), logs: &logs{}, clock: &fakeClock{}}
	w.target = httptest.NewUnstartedServer(recorder(w.toTarget, targetAnswer))
	w.target.EnableHTTP2 = true
	w.target.StartTLS()
	t.Cleanup(w.target.Close)
	w.egress = httptest.NewUnstartedServer(recorder(w.toEgress, nil))
	w.egress.Config.ConnState = func(_ net.Conn, state http.ConnState) {
		if state == http.StateNew {
			w.egressConns.Add(1)
		}
	}
	w.egress.StartTLS()
	t.Cleanup(w.egress.Close)
	w.dialed.Store(w.target.Listener.Addr().String())

	// The trust bundle holds the CA of both test servers, as the sandbox's
	// system bundle holds the public CAs and E2B's CA.
	dir := t.TempDir()
	bundle := filepath.Join(dir, "ca-certificates.crt")
	pemOf := func(s *httptest.Server) []byte {
		return pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: s.Certificate().Raw})
	}
	require.NoError(t, os.WriteFile(bundle, append(pemOf(w.target), pemOf(w.egress)...), 0o600))
	w.hosts = filepath.Join(dir, "decrypt-list.json")
	w.events = filepath.Join(dir, "events.jsonl")
	w.list(t, DecryptList{Hosts: []string{"example.com"}, Ports: []int{w.port(t)}})

	caCert, caKey := newCA(t)
	certs, err := certcache.NewFromCA(caCert, caKey, 100, time.Hour)
	require.NoError(t, err)
	egressURL, err := url.Parse(w.egress.URL)
	require.NoError(t, err)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = ln.Close() })
	w.addr = ln.Addr().String()
	w.f = New(Config{
		Egress:         egressURL,
		Certs:          certs,
		Bundle:         bundle,
		DecryptList:    w.hosts,
		Events:         w.events,
		OriginalTarget: func(net.Conn) (string, error) { return w.dialed.Load().(string), nil },
		FirstBytesWait: time.Second,
		Wall:           w.clock.wall,
		Logger:         slog.New(slog.NewTextHandler(w.logs, nil)),
	})
	go func() { _ = w.f.Serve(ln) }()

	w.pool = x509.NewCertPool()
	w.pool.AddCert(caCert)
	transport := &http.Transport{
		DialContext:       func(context.Context, string, string) (net.Conn, error) { return net.Dial("tcp", w.addr) },
		TLSClientConfig:   &tls.Config{RootCAs: w.pool},
		ForceAttemptHTTP2: true,
	}
	w.program = &http.Client{Transport: transport}
	return w
}

// list writes the decrypt list. The forwarder reads it at the next
// connection; a new size marks the change.
func (w *world) list(t *testing.T, list DecryptList) {
	t.Helper()
	data, err := json.Marshal(list)
	require.NoError(t, err)
	require.NoError(t, os.WriteFile(w.hosts, data, 0o600))
}

func (w *world) port(t *testing.T) int {
	t.Helper()
	_, text, err := net.SplitHostPort(w.dialed.Load().(string))
	require.NoError(t, err)
	port, err := strconv.Atoi(text)
	require.NoError(t, err)
	return port
}

func (w *world) url(t *testing.T, rest string) string {
	return "https://example.com:" + strconv.Itoa(w.port(t)) + rest
}

func (w *world) do(t *testing.T, req *http.Request) (*http.Response, string) {
	t.Helper()
	resp, err := w.program.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	return resp, string(body)
}

// issuer dials the forwarder with TLS for sni and says who signed the
// certificate the program sees: the forwarder's CA or the target's own.
func (w *world) issuer(t *testing.T, sni string, protos ...string) string {
	t.Helper()
	conn, err := tls.Dial("tcp", w.addr, &tls.Config{ServerName: sni, InsecureSkipVerify: true, NextProtos: protos})
	require.NoError(t, err)
	defer conn.Close()
	return conn.ConnectionState().PeerCertificates[0].Issuer.String()
}

// listen starts a TCP server on a port that the decrypt list does not name.
func listen(t *testing.T, serve func(net.Conn)) string {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	t.Cleanup(func() { _ = ln.Close() })
	go func() {
		for {
			conn, err := ln.Accept()
			if err != nil {
				return
			}
			go func() {
				defer conn.Close()
				serve(conn)
			}()
		}
	}()
	return ln.Addr().String()
}

func echo(conn net.Conn) { _, _ = io.Copy(conn, conn) } // echo until the test closes

func TestForwarderSendsAPlainRequestToItsTarget(t *testing.T) {
	w := newWorld(t, nil)
	req, err := http.NewRequest("POST", w.url(t, "/v1/items?page=2"), strings.NewReader("payload"))
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer real-token-of-the-program")
	req.Header.Set("X-Ren-Target", "https://evil.test/")
	resp, body := w.do(t, req)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, 2, resp.ProtoMajor, "the program gets HTTP/2")
	require.Contains(t, body, "from example.com")

	got := <-w.toTarget
	require.Equal(t, "/v1/items?page=2", got.URL.RequestURI())
	require.Equal(t, "Bearer real-token-of-the-program", got.Header.Get("Authorization"))
	require.Empty(t, got.Header.Get("X-Ren-Target"), "a program's x-ren-* header never leaves")
	gotBody, _ := io.ReadAll(got.Body)
	require.Equal(t, "payload", string(gotBody))
	require.Empty(t, w.toEgress, "a plain request does not reach the egress")
}

func TestForwarderSendsACredentialRequestToTheEgress(t *testing.T) {
	for name, place := range map[string]func(*http.Request){
		"header": func(r *http.Request) { r.Header.Set("Authorization", "Bearer ren:GITHUB") },
		"query":  func(r *http.Request) { r.URL.RawQuery = "key=ren:GITHUB" },
		"path":   func(r *http.Request) { r.URL.Path = "/bot/ren:TELEGRAM/send" },
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t, nil)
			req, err := http.NewRequest("POST", w.url(t, "/v1/items"), strings.NewReader("payload"))
			require.NoError(t, err)
			place(req)
			req.Header.Set("X-Ren-Login", "forged:x")
			resp, _ := w.do(t, req)
			require.Equal(t, http.StatusOK, resp.StatusCode)

			got := <-w.toEgress
			target, err := url.Parse(got.Header.Get("X-Ren-Target"))
			require.NoError(t, err)
			require.Equal(t, "https", target.Scheme)
			require.Equal(t, strings.TrimPrefix(w.url(t, ""), "https://"), target.Host)
			require.Equal(t, req.URL.RequestURI(), target.RequestURI())
			require.Empty(t, got.Header.Get("X-Ren-Login"), "the provider adds the login, never the program")
			gotBody, _ := io.ReadAll(got.Body)
			require.Equal(t, "payload", string(gotBody))
			require.Empty(t, w.toTarget, "a credential request does not reach its target directly")
		})
	}
}

func TestForwarderTreatsAPlaceholderInABodyAsText(t *testing.T) {
	w := newWorld(t, nil)
	req, err := http.NewRequest("POST", w.url(t, "/v1/messages"), strings.NewReader(`{"text":"use ren:GITHUB"}`))
	require.NoError(t, err)
	resp, _ := w.do(t, req)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	<-w.toTarget
	require.Empty(t, w.toEgress)
}

func TestForwarderStreamsTheAnswer(t *testing.T) {
	release := make(chan struct{})
	w := newWorld(t, func(rw http.ResponseWriter, r *http.Request) {
		rw.Header().Set("Content-Type", "text/event-stream")
		_, _ = fmt.Fprint(rw, "data: 1\n\n") // a write error ends the test's read, which the test reports
		rw.(http.Flusher).Flush()
		<-release
	})
	defer close(release)
	req, err := http.NewRequest("GET", w.url(t, "/events"), nil)
	require.NoError(t, err)
	resp, err := w.program.Do(req)
	require.NoError(t, err)
	defer resp.Body.Close()
	line := make(chan string, 1)
	go func() {
		read, _ := bufio.NewReader(resp.Body).ReadString('\n') // an error leaves the line empty, which the test reports
		line <- read
	}()
	select {
	case got := <-line:
		require.Equal(t, "data: 1\n", got)
	case <-time.After(2 * time.Second):
		t.Fatal("the first event did not reach the program while the stream stayed open")
	}
}

// A port that the forwarder does not read is copied at once: a server that
// speaks first (SSH, SMTP, MySQL) reaches the program, and bytes that look
// like HTTP stay as they are.
func TestForwarderCopiesAnotherPortWithoutReading(t *testing.T) {
	w := newWorld(t, nil)
	w.dialed.Store(listen(t, func(conn net.Conn) {
		_, _ = conn.Write([]byte("220 mail.test ESMTP\r\n")) // the test reads the greeting
		echo(conn)
	}))
	conn, err := net.Dial("tcp", w.addr)
	require.NoError(t, err)
	defer conn.Close()
	require.NoError(t, conn.SetReadDeadline(time.Now().Add(500*time.Millisecond)))
	greeting, err := bufio.NewReader(conn).ReadString('\n')
	require.NoError(t, err, "the greeting arrives before the program sends a byte")
	require.Equal(t, "220 mail.test ESMTP\r\n", greeting)
	_, err = conn.Write([]byte("SSH-2.0-OpenSSH_9.6\r\n"))
	require.NoError(t, err)
	got := make([]byte, len("SSH-2.0-OpenSSH_9.6\r\n"))
	_, err = io.ReadFull(conn, got)
	require.NoError(t, err)
	require.Equal(t, "SSH-2.0-OpenSSH_9.6\r\n", string(got))
}

// On a port that it reads, the forwarder takes only a method and a space as
// HTTP. It stops at the first byte that no method can start with.
func TestForwarderCopiesBytesThatAreNotHTTPOnAPortItReads(t *testing.T) {
	cases := []string{"\x00\x01binary", "SSH-2.0-OpenSSH_9.6\r\n", "GETX / HTTP/1.1\r\n", "PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n"}
	for _, sent := range cases {
		t.Run(strconv.Quote(sent), func(t *testing.T) {
			w := newWorld(t, nil)
			addr := listen(t, echo)
			w.dialed.Store(addr)
			_, port, _ := net.SplitHostPort(addr)
			named, _ := strconv.Atoi(port)
			w.list(t, DecryptList{Ports: []int{named}})
			conn, err := net.Dial("tcp", w.addr)
			require.NoError(t, err)
			defer conn.Close()
			_, err = conn.Write([]byte(sent))
			require.NoError(t, err)
			got := make([]byte, len(sent))
			_, err = io.ReadFull(conn, got)
			require.NoError(t, err)
			require.Equal(t, sent, string(got))
		})
	}
}

// A server that speaks first on a port that the forwarder reads waits until
// the forwarder stops waiting for the program, then works.
func TestForwarderCopiesAServerThatSpeaksFirstAfterTheWait(t *testing.T) {
	w := newWorld(t, nil)
	addr := listen(t, func(conn net.Conn) { _, _ = conn.Write([]byte("220 ready\r\n")) }) // the test reads the greeting
	w.dialed.Store(addr)
	_, port, _ := net.SplitHostPort(addr)
	named, _ := strconv.Atoi(port)
	w.list(t, DecryptList{Ports: []int{named}})
	conn, err := net.Dial("tcp", w.addr)
	require.NoError(t, err)
	defer conn.Close()
	require.NoError(t, conn.SetReadDeadline(time.Now().Add(3*time.Second)))
	greeting, err := bufio.NewReader(conn).ReadString('\n')
	require.NoError(t, err)
	require.Equal(t, "220 ready\r\n", greeting)
}

// A program that sends its first request seconds after the TLS handshake
// still gets its placeholder sent to the egress.
func TestForwarderWaitsForTheFirstRequest(t *testing.T) {
	w := newWorld(t, nil)
	conn, err := tls.Dial("tcp", w.addr, &tls.Config{RootCAs: w.pool, ServerName: "example.com", NextProtos: []string{"http/1.1"}})
	require.NoError(t, err)
	defer conn.Close()
	time.Sleep(500 * time.Millisecond) // the program's own delay, shorter than the forwarder's wait
	_, err = fmt.Fprintf(conn, "GET /late HTTP/1.1\r\nHost: example.com:%d\r\nAuthorization: Bearer ren:GITHUB\r\n\r\n", w.port(t))
	require.NoError(t, err)
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	require.NoError(t, err)
	_ = resp.Body.Close() // only the status matters
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, "/late", (<-w.toEgress).Header.Get("X-Ren-Target")[len(w.url(t, "")):])
}

// The decrypt set: the listed hosts, and with a credential for any host
// every host but those that break when decrypted. The target's port is
// named in every step.
func TestForwarderDecryptsOnlyTheDecryptSet(t *testing.T) {
	w := newWorld(t, nil)
	target := w.target.Certificate().Issuer.String()
	forwarder := "CN=sandbox forwarder ca"
	steps := []struct {
		name   string
		list   DecryptList
		sni    string
		protos []string
		issuer string
	}{
		{"a listed host", DecryptList{Hosts: []string{"example.com"}}, "example.com", nil, forwarder},
		{"a host under a listed wildcard", DecryptList{Hosts: []string{"*.example.com"}}, "api.example.com", nil, forwarder},
		{"the apex of a listed wildcard", DecryptList{Hosts: []string{"*.example.com"}}, "example.com", nil, target},
		{"a host that is not listed", DecryptList{Hosts: []string{"api.example.com"}}, "example.com", nil, target},
		{"any host", DecryptList{IncludesAnyHost: true}, "example.com", nil, forwarder},
		{"any host, a host that breaks when decrypted", DecryptList{IncludesAnyHost: true}, "registry.npmjs.org", nil, target},
		{"any host, the same host named by a credential", DecryptList{IncludesAnyHost: true, Hosts: []string{"registry.npmjs.org"}}, "registry.npmjs.org", nil, forwarder},
	}
	for _, step := range steps {
		step.list.Ports = []int{w.port(t)}
		w.list(t, step.list)
		require.Equal(t, step.issuer, w.issuer(t, step.sni, step.protos...), step.name)
	}
}

// A listed host whose program offers only a protocol that is not HTTP is
// copied: the program finishes its handshake with the target.
func TestForwarderCopiesTLSThatOffersAnotherProtocol(t *testing.T) {
	w := newWorld(t, nil)
	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: w.target.TLS.Certificates, NextProtos: []string{"postgresql"}})
	require.NoError(t, err)
	defer ln.Close()
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		_ = conn.(*tls.Conn).Handshake() // the program reports a failed handshake
	}()
	w.dialed.Store(ln.Addr().String())
	w.list(t, DecryptList{Hosts: []string{"example.com"}, Ports: []int{w.port(t)}})
	conn, err := tls.Dial("tcp", w.addr, &tls.Config{ServerName: "example.com", InsecureSkipVerify: true, NextProtos: []string{"postgresql"}})
	require.NoError(t, err)
	defer conn.Close()
	require.Equal(t, "postgresql", conn.ConnectionState().NegotiatedProtocol)
	require.Equal(t, w.target.Certificate().Issuer.String(), conn.ConnectionState().PeerCertificates[0].Issuer.String())
}

// Inside a decrypted connection, bytes that are not HTTP go to the target
// over TLS.
func TestForwarderSendsDecryptedBytesThatAreNotHTTPOverTLS(t *testing.T) {
	w := newWorld(t, nil)
	cert := w.target.TLS.Certificates[0]
	ln, err := tls.Listen("tcp", "127.0.0.1:0", &tls.Config{Certificates: []tls.Certificate{cert}})
	require.NoError(t, err)
	defer ln.Close()
	go func() {
		conn, err := ln.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		echo(conn)
	}()
	w.dialed.Store(ln.Addr().String())
	w.list(t, DecryptList{Hosts: []string{"example.com"}, Ports: []int{w.port(t)}})
	conn, err := tls.Dial("tcp", w.addr, &tls.Config{RootCAs: w.pool, ServerName: "example.com"})
	require.NoError(t, err)
	defer conn.Close()
	_, err = conn.Write([]byte("*1\r\n$4\r\nPING\r\n"))
	require.NoError(t, err)
	got := make([]byte, len("*1\r\n$4\r\nPING\r\n"))
	_, err = io.ReadFull(conn, got)
	require.NoError(t, err)
	require.Equal(t, "*1\r\n$4\r\nPING\r\n", string(got))
}

func TestForwarderLearnsAHostThatRefusesItsCertificate(t *testing.T) {
	w := newWorld(t, nil)
	_, err := tls.Dial("tcp", w.addr, &tls.Config{ServerName: "example.com"})
	require.Error(t, err, "a program with its own trust store refuses the forwarder's certificate")
	require.Eventually(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, time.Second, 10*time.Millisecond)
	require.Equal(t, w.target.Certificate().Issuer.String(), w.issuer(t, "example.com"), "the next connection is copied")
}

func TestForwarderLearnsAHostThatAsksForAClientCertificate(t *testing.T) {
	w := newWorld(t, nil)
	mtls := httptest.NewUnstartedServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {}))
	mtls.TLS = &tls.Config{ClientAuth: tls.RequireAnyClientCert, Certificates: w.target.TLS.Certificates}
	mtls.StartTLS()
	defer mtls.Close()
	w.dialed.Store(mtls.Listener.Addr().String())
	w.list(t, DecryptList{Hosts: []string{"example.com"}, Ports: []int{w.port(t)}})
	req, err := http.NewRequest("GET", w.url(t, "/"), nil)
	require.NoError(t, err)
	resp, _ := w.do(t, req)
	require.Equal(t, http.StatusBadGateway, resp.StatusCode, "only the program has the client certificate")
	require.Contains(t, w.logs.String(), "the target asked for a client certificate")
	require.Equal(t, w.target.Certificate().Issuer.String(), w.issuer(t, "example.com"), "the next connection is copied")
}

func TestForwarderClosesAConnectionThatWasNotRedirected(t *testing.T) {
	w := newWorld(t, nil)
	w.dialed.Store(w.addr)
	conn, err := net.Dial("tcp", w.addr)
	require.NoError(t, err)
	defer conn.Close()
	_, _ = conn.Write([]byte("GET / HTTP/1.1\r\nHost: example.com\r\n\r\n")) // the forwarder may close first
	require.NoError(t, conn.SetReadDeadline(time.Now().Add(2*time.Second)))
	read, err := conn.Read(make([]byte, 1))
	require.Error(t, err, "a program that dials the forwarder itself gets its connection closed")
	require.Zero(t, read)
}

func TestForwarderPassesAWebSocketUpgrade(t *testing.T) {
	w := newWorld(t, func(rw http.ResponseWriter, r *http.Request) {
		conn, buf, err := rw.(http.Hijacker).Hijack()
		if err != nil {
			return
		}
		defer conn.Close()
		_, _ = buf.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n") // the test reads the answer
		_ = buf.Flush()
		_, _ = io.Copy(conn, buf) // echo the frames until the test closes
	})
	conn, err := tls.Dial("tcp", w.addr, &tls.Config{RootCAs: w.pool, ServerName: "example.com", NextProtos: []string{"http/1.1"}})
	require.NoError(t, err)
	defer conn.Close()
	_, err = fmt.Fprintf(conn, "GET /ws HTTP/1.1\r\nHost: example.com:%d\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n", w.port(t))
	require.NoError(t, err)
	reader := bufio.NewReader(conn)
	status, err := reader.ReadString('\n')
	require.NoError(t, err)
	require.Contains(t, status, "101")
	for line, _ := reader.ReadString('\n'); line != "\r\n"; line, _ = reader.ReadString('\n') {
	}
	_, err = conn.Write([]byte("frame"))
	require.NoError(t, err)
	got := make([]byte, 5)
	_, err = io.ReadFull(reader, got)
	require.NoError(t, err)
	require.Equal(t, "frame", string(got))
}

// A connection to the egress's own host is never decrypted, also with a
// credential for any host: a credential request to the forward entry would
// come back into it without the sandbox's login.
func TestForwarderNeverDecryptsItsEgress(t *testing.T) {
	egress, err := url.Parse("https://egress.ren.test")
	require.NoError(t, err)
	f := New(Config{Egress: egress, Logger: slog.New(slog.NewTextHandler(io.Discard, nil))})
	require.False(t, f.decrypts("egress.ren.test", "client", fromMachine, DecryptList{IncludesAnyHost: true}))
	require.False(t, f.decrypts("EGRESS.ren.test", "client", fromMachine, DecryptList{Hosts: []string{"egress.ren.test"}}))
	require.True(t, f.decrypts("api.ren.test", "client", fromMachine, DecryptList{IncludesAnyHost: true}))
}

// After a resume, the connections to the egress that the forwarder kept are
// gone at the provider. A wall clock that jumps ahead of the monotonic clock
// marks the resume, and the next credential request opens a new connection.
func TestForwarderOpensANewEgressConnectionAfterAResume(t *testing.T) {
	w := newWorld(t, nil)
	send := func() {
		req, err := http.NewRequest("GET", w.url(t, "/v1"), nil)
		require.NoError(t, err)
		req.Header.Set("Authorization", "Bearer ren:GITHUB")
		resp, _ := w.do(t, req)
		require.Equal(t, http.StatusOK, resp.StatusCode)
		<-w.toEgress
	}
	send()
	send()
	require.Equal(t, int32(1), w.egressConns.Load(), "requests share one egress connection")
	w.clock.jump(5 * time.Second)
	send()
	require.Equal(t, int32(2), w.egressConns.Load(), "a resume drops the kept connection")
}

// OpenSSL, which curl, apk and Python use, sends its alert for a certificate
// it does not trust before it encrypts its records. The forwarder cannot
// read that alert, and learns the host all the same.
func TestForwarderLearnsAHostThatOpenSSLRefuses(t *testing.T) {
	openssl, err := exec.LookPath("openssl")
	if err != nil {
		t.Skip("no openssl on this machine")
	}
	w := newWorld(t, nil)
	other, _ := newCA(t)
	trusted := filepath.Join(t.TempDir(), "other.pem")
	require.NoError(t, os.WriteFile(trusted, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: other.Raw}), 0o600))
	refused := exec.Command(openssl, "s_client", "-connect", w.addr, "-servername", "example.com", "-CAfile", trusted, "-verify_return_error")
	refused.Stdin = strings.NewReader("")
	_ = refused.Run() // the refusal is the point: s_client exits with an error
	require.Eventually(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, 2*time.Second, 10*time.Millisecond)
	shown := exec.Command("sh", "-c", openssl+" s_client -connect "+w.addr+" -servername example.com </dev/null 2>/dev/null | "+openssl+" x509 -noout -issuer")
	issuer, err := shown.Output()
	require.NoError(t, err)
	require.Contains(t, string(issuer), "Acme Co", "the next OpenSSL connection is copied")
	require.Equal(t, "CN=sandbox forwarder ca", w.issuer(t, "example.com"), "a Go program is still decrypted")
}

// A host that one TLS stack refuses is copied only for that stack: another
// program on the same host keeps its credentials.
func TestForwarderLearnsARefusalOnlyForTheProgramThatRefused(t *testing.T) {
	w := newWorld(t, nil)
	other := &tls.Config{ServerName: "example.com", MaxVersion: tls.VersionTLS12, CipherSuites: []uint16{tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384, tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384}}
	_, err := tls.Dial("tcp", w.addr, other)
	require.Error(t, err, "a program with its own trust store refuses the forwarder's certificate")
	require.Eventually(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, time.Second, 10*time.Millisecond)

	copied := other.Clone()
	copied.InsecureSkipVerify = true
	conn, err := tls.Dial("tcp", w.addr, copied)
	require.NoError(t, err)
	require.Equal(t, w.target.Certificate().Issuer.String(), conn.ConnectionState().PeerCertificates[0].Issuer.String(), "the program that refused is copied")
	_ = conn.Close() // only the certificate mattered
	require.Equal(t, "CN=sandbox forwarder ca", w.issuer(t, "example.com"), "another program is still decrypted")
}

// A program stopped during its handshake closes it once. That is not a
// refusal; a second close within a minute from the same TLS stack is.
func TestForwarderLearnsAClosedHandshakeOnlyTheSecondTime(t *testing.T) {
	w := newWorld(t, nil)
	hello := func() {
		conn, err := net.Dial("tcp", w.addr)
		require.NoError(t, err)
		client := tls.Client(conn, &tls.Config{ServerName: "example.com", InsecureSkipVerify: true})
		go func() { _ = client.Handshake() }() // the test closes the connection mid-handshake
		reader := bufio.NewReader(conn)
		_, _ = reader.Peek(1) // the forwarder's ServerHello: the handshake is under way
		_ = conn.Close()
	}
	hello()
	require.Never(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, 300*time.Millisecond, 20*time.Millisecond)
	require.Equal(t, "CN=sandbox forwarder ca", w.issuer(t, "example.com"), "one close does not stop the decryption")
	hello()
	require.Eventually(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, time.Second, 10*time.Millisecond)
}

// A refusal lasts an hour, and is written to the events file that Ren relays.
func TestForwarderCopiesARefusedHostForAnHourAndWritesAnEvent(t *testing.T) {
	w := newWorld(t, nil)
	start := time.Now()
	now := start
	var mu sync.Mutex
	w.f.refusals.now = func() time.Time {
		mu.Lock()
		defer mu.Unlock()
		return now
	}
	_, err := tls.Dial("tcp", w.addr, &tls.Config{ServerName: "example.com"})
	require.Error(t, err, "a program with its own trust store refuses the forwarder's certificate")
	require.Eventually(t, func() bool { return strings.Contains(w.logs.String(), "copying a host unread") }, time.Second, 10*time.Millisecond)
	require.Equal(t, w.target.Certificate().Issuer.String(), w.issuer(t, "example.com"))

	data, err := os.ReadFile(w.events)
	require.NoError(t, err)
	var event map[string]string
	require.NoError(t, json.Unmarshal(data, &event))
	require.Equal(t, "example.com", event["host"])
	require.Equal(t, fromMachine, event["source"])
	require.Equal(t, "the program refused the forwarder's certificate", event["reason"])

	mu.Lock()
	now = start.Add(refusalLasts + time.Second)
	mu.Unlock()
	require.Equal(t, "CN=sandbox forwarder ca", w.issuer(t, "example.com"), "after an hour the host is decrypted again")
}

// A container has its own trust store. Its refusal does not stop the
// decryption for a program on the machine with the same TLS stack, and a
// target that asks for a client certificate is copied for every source.
func TestForwarderKeepsARefusalToItsSource(t *testing.T) {
	r := &refusals{logger: slog.New(slog.NewTextHandler(io.Discard, nil)), now: time.Now, until: map[string]time.Time{}, doubtful: map[string]time.Time{}}
	r.add("example.com", "stack", fromContainer, "refused", false)
	require.True(t, r.has("example.com", "stack", fromContainer))
	require.False(t, r.has("example.com", "stack", fromMachine))
	r.add("mtls.example.com", everyone, everyone, "client certificate", false)
	require.True(t, r.has("mtls.example.com", "stack", fromMachine))
	require.True(t, r.has("mtls.example.com", "other", fromContainer))
}

// WebDAV and CalDAV servers take credentials: their methods are HTTP.
func TestForwarderReadsAWebDAVRequest(t *testing.T) {
	w := newWorld(t, nil)
	req, err := http.NewRequest("PROPFIND", w.url(t, "/remote.php/dav/"), nil)
	require.NoError(t, err)
	req.Header.Set("Authorization", "Bearer ren:NEXTCLOUD")
	resp, _ := w.do(t, req)
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, "PROPFIND", (<-w.toEgress).Method)
}

// An HTTP/1.0 request without Host goes to the address the program dialed.
func TestForwarderSendsARequestWithoutHostToTheAddressDialed(t *testing.T) {
	w := newWorld(t, nil)
	plain := httptest.NewServer(recorder(w.toTarget, nil))
	defer plain.Close()
	w.dialed.Store(plain.Listener.Addr().String())
	_, port, _ := net.SplitHostPort(plain.Listener.Addr().String())
	named, _ := strconv.Atoi(port)
	w.list(t, DecryptList{Ports: []int{named}})
	conn, err := net.Dial("tcp", w.addr)
	require.NoError(t, err)
	defer conn.Close()
	_, err = conn.Write([]byte("GET /old HTTP/1.0\r\n\r\n"))
	require.NoError(t, err)
	resp, err := http.ReadResponse(bufio.NewReader(conn), nil)
	require.NoError(t, err)
	_ = resp.Body.Close() // only the status matters
	require.Equal(t, http.StatusOK, resp.StatusCode)
	require.Equal(t, "/old", (<-w.toTarget).URL.Path)
}
