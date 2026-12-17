// Package forward is the sandbox forwarder of split mode (Ren fork change 16).
package forward

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"github.com/ironsh/iron-proxy/internal/certcache"
	"github.com/ironsh/iron-proxy/internal/ren"
	"golang.org/x/net/http2"
)

// Config configures a forwarder.
type Config struct {
	// Egress is the URL of the egress's forward entry.
	Egress *url.URL
	// Certs signs the certificates shown to programs.
	Certs *certcache.Cache
	// Bundle is the trust bundle, read again when it changes.
	Bundle string
	// DecryptList is the file Ren writes, read again when it changes.
	DecryptList string
	// Events gets one line per learned refusal.
	Events string
	// OriginalTarget returns where a redirected connection was going.
	OriginalTarget func(net.Conn) (string, error)
	// FirstBytesWait bounds the wait for a program's first bytes (default 60s).
	FirstBytesWait time.Duration
	// Wall reads the wall clock (default time.Now); tests move it.
	Wall   func() time.Time
	Logger *slog.Logger
}

// Forwarder decides per connection, then per request, where it goes.
type Forwarder struct {
	cfg      Config
	trust    *trust
	toEgress *trustedTransport
	list     *listFile
	refusals *refusals
	resume   *resumeCheck
}

// New builds a forwarder.
func New(cfg Config) *Forwarder {
	if cfg.FirstBytesWait == 0 {
		cfg.FirstBytesWait = 60 * time.Second
	}
	if cfg.Wall == nil {
		cfg.Wall = func() time.Time { return time.Now().Round(0) }
	}
	t := &trust{path: cfg.Bundle}
	return &Forwarder{
		cfg:      cfg,
		trust:    t,
		list:     &listFile{path: cfg.DecryptList, logger: cfg.Logger},
		refusals: &refusals{logger: cfg.Logger, events: cfg.Events, now: time.Now, until: map[string]time.Time{}, doubtful: map[string]time.Time{}},
		resume:   &resumeCheck{wall: cfg.Wall},
		toEgress: &trustedTransport{trust: t, build: func(pool *x509.CertPool) *http.Transport {
			return &http.Transport{
				TLSClientConfig:     &tls.Config{RootCAs: pool, MinVersion: tls.VersionTLS12},
				ForceAttemptHTTP2:   true,
				MaxIdleConnsPerHost: 32,
				IdleConnTimeout:     90 * time.Second,
			}
		}},
	}
}

// Serve takes connections until ln closes.
func (f *Forwarder) Serve(ln net.Listener) error {
	for {
		conn, err := ln.Accept()
		if err != nil {
			return err
		}
		go f.handle(conn)
	}
}

// methods are read as HTTP, each with its space: HTTP, WebDAV and CalDAV.
var methods = []string{
	"GET ", "POST ", "PUT ", "HEAD ", "DELETE ", "OPTIONS ", "PATCH ", "CONNECT ", "TRACE ",
	"PROPFIND ", "PROPPATCH ", "MKCOL ", "COPY ", "MOVE ", "LOCK ", "UNLOCK ", "REPORT ", "SEARCH ", "MKCALENDAR ", "QUERY ",
}

// handle reads only ports 80, 443 and the listed ports, and copies the rest at once.
func (f *Forwarder) handle(conn net.Conn) {
	defer conn.Close()
	target, err := f.cfg.OriginalTarget(conn)
	// Not redirected: something dialed the forwarder itself.
	if err != nil || target == conn.LocalAddr().String() {
		return
	}
	_, portText, _ := net.SplitHostPort(target) // target comes from SO_ORIGINAL_DST, always host:port
	port, _ := strconv.Atoi(portText)
	list := f.list.current()
	if port != 80 && port != 443 && !slices.Contains(list.Ports, port) {
		f.copyUnread(conn, target)
		return
	}

	reader := bufio.NewReader(conn)
	_ = conn.SetReadDeadline(time.Now().Add(f.cfg.FirstBytesWait)) // a failed deadline only makes the reads wait longer
	first, err := reader.Peek(1)
	if err != nil {
		_ = conn.SetReadDeadline(time.Time{}) // as above
		// The program sent nothing in time: the server may speak first.
		if isTimeout(err) {
			f.copyUnread(conn, target)
		}
		return
	}
	peeked := &peekedConn{Conn: conn, r: reader}
	switch {
	case first[0] == 0x16 && port != 80:
		f.serveTLS(peeked, reader, target, list)
	case port != 443:
		speaksHTTP, err := isHTTP(reader)
		_ = conn.SetReadDeadline(time.Time{})
		if err != nil && !isTimeout(err) {
			return
		}
		if speaksHTTP {
			f.serveHTTP(peeked, "http", target, "")
			return
		}
		f.copyUnread(peeked, target)
	default:
		_ = conn.SetReadDeadline(time.Time{})
		f.copyUnread(peeked, target)
	}
}

// serveTLS decrypts only a host in the decrypt set whose program offers HTTP.
func (f *Forwarder) serveTLS(conn *peekedConn, reader *bufio.Reader, target string, list DecryptList) {
	hello, raw, err := peekHello(conn)
	_ = conn.SetReadDeadline(time.Time{}) // a failed deadline only makes the reads wait longer
	replay := &peekedConn{Conn: conn.Conn, r: io.MultiReader(bytes.NewReader(raw), reader)}
	offersHTTP := len(hello.protos) == 0 || slices.Contains(hello.protos, "h2") || slices.Contains(hello.protos, "http/1.1")
	source := sourceOf(conn)
	if err != nil || hello.sni == "" || !offersHTTP || !f.decrypts(hello.sni, hello.fingerprint, source, list) {
		f.copyUnread(replay, target)
		return
	}
	cert, err := f.cfg.Certs.GetOrCreate(hello.sni)
	if err != nil {
		f.cfg.Logger.Warn("forward: no certificate", slog.String("sni", hello.sni), slog.String("error", err.Error()))
		return
	}
	plain := tls.Server(replay, &tls.Config{Certificates: []tls.Certificate{*cert}, NextProtos: []string{"h2", "http/1.1"}})
	ctx, cancel := context.WithTimeout(context.Background(), f.cfg.FirstBytesWait)
	defer cancel()
	if err := plain.HandshakeContext(ctx); err != nil {
		if found := refusalOf(err); found != notRefused {
			f.refusals.add(strings.ToLower(hello.sni), hello.fingerprint, source, "the program refused the forwarder's certificate", found == maybeRefused)
		}
		return
	}
	if plain.ConnectionState().NegotiatedProtocol == "h2" {
		f.serveHTTP(plain, "https", target, hello.sni)
		return
	}
	inner := bufio.NewReader(plain)
	_ = plain.SetReadDeadline(time.Now().Add(f.cfg.FirstBytesWait)) // as above
	speaksHTTP, err := isHTTP(inner)
	_ = plain.SetReadDeadline(time.Time{})
	if err != nil && !isTimeout(err) {
		return
	}
	opened := &peekedConn{Conn: plain, r: inner}
	if speaksHTTP {
		f.serveHTTP(opened, "https", target, hello.sni)
		return
	}
	f.copyOverTLS(opened, target, hello.sni, plain.ConnectionState().NegotiatedProtocol)
}

// isHTTP reads only as many bytes as it takes to match a method and a space.
func isHTTP(r *bufio.Reader) (bool, error) {
	for n := 1; ; n++ {
		peeked, err := r.Peek(n)
		if err != nil {
			return false, err
		}
		prefix := string(peeked)
		possible := false
		for _, method := range methods {
			if method == prefix {
				return true, nil
			}
			possible = possible || strings.HasPrefix(method, prefix)
		}
		if !possible {
			return false, nil
		}
	}
}

// refusal says whether a failed handshake means the program refused the certificate.
type refusal int

const (
	notRefused refusal = iota
	// maybeRefused: a close or a reset, which a stopped program also causes.
	maybeRefused
	// refused: an alert, or OpenSSL's alert seen as a bad record MAC.
	refused
)

func refusalOf(err error) refusal {
	var opErr *net.OpError
	if errors.As(err, &opErr) && opErr.Op == "remote error" {
		switch opErr.Err.Error() {
		case "tls: unknown certificate authority", "tls: bad certificate", "tls: unknown certificate":
			return refused
		}
		return notRefused
	}
	if errors.As(err, &opErr) && opErr.Op == "local error" && opErr.Err.Error() == "tls: bad record MAC" {
		return refused
	}
	if errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET) {
		return maybeRefused
	}
	return notRefused
}

func isTimeout(err error) bool {
	return errors.Is(err, os.ErrDeadlineExceeded)
}

// copyUnread copies bytes both ways between conn and its target.
func (f *Forwarder) copyUnread(conn net.Conn, target string) {
	upstream, err := net.DialTimeout("tcp", target, 30*time.Second)
	if err != nil {
		return
	}
	copyBoth(conn, upstream)
}

// copyOverTLS sends decrypted bytes that are not HTTP to the target over TLS.
func (f *Forwarder) copyOverTLS(conn net.Conn, target, sni, proto string) {
	pool, err := f.trust.current()
	if err != nil {
		f.cfg.Logger.Warn("forward: trust bundle", slog.String("error", err.Error()))
		return
	}
	config := f.upstreamTLS(pool, sni, sni)
	if proto != "" {
		config.NextProtos = []string{proto}
	}
	upstream, err := tls.DialWithDialer(&net.Dialer{Timeout: 30 * time.Second}, "tcp", target, config)
	if err != nil {
		return
	}
	copyBoth(conn, upstream)
}

// upstreamTLS sends no client certificate; a target that asks for one is copied from then on.
func (f *Forwarder) upstreamTLS(pool *x509.CertPool, serverName, sni string) *tls.Config {
	return &tls.Config{
		RootCAs:    pool,
		ServerName: serverName,
		MinVersion: tls.VersionTLS12,
		GetClientCertificate: func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			f.refusals.add(strings.ToLower(sni), everyone, everyone, "the target asked for a client certificate", false)
			return &tls.Certificate{}, nil
		},
	}
}

func copyBoth(conn, upstream net.Conn) {
	defer upstream.Close()
	done := make(chan struct{}, 2)
	go func() {
		_, _ = io.Copy(upstream, conn) // either side may close first
		closeWrite(upstream)
		done <- struct{}{}
	}()
	go func() {
		_, _ = io.Copy(conn, upstream) // as above
		closeWrite(conn)
		done <- struct{}{}
	}()
	<-done
	<-done
}

func closeWrite(conn net.Conn) {
	if half, ok := conn.(interface{ CloseWrite() error }); ok {
		_ = half.CloseWrite() // the peer may be gone
	}
}

// serveHTTP sends each credential request to the egress and every other request to its target.
func (f *Forwarder) serveHTTP(conn net.Conn, scheme, target, sni string) {
	_, port, _ := net.SplitHostPort(target) // target comes from SO_ORIGINAL_DST, always host:port
	toTarget := &trustedTransport{trust: f.trust, build: func(pool *x509.CertPool) *http.Transport {
		return &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return (&net.Dialer{Timeout: 30 * time.Second}).DialContext(ctx, "tcp", target)
			},
			// The transport sets the server name of each request.
			TLSClientConfig:   f.upstreamTLS(pool, "", sni),
			ForceAttemptHTTP2: true,
		}
	}}
	defer toTarget.CloseIdleConnections()
	handler := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			for name := range pr.Out.Header {
				if strings.HasPrefix(strings.ToLower(name), "x-ren-") {
					pr.Out.Header.Del(name)
				}
			}
			// Without Host (HTTP/1.0): the TLS server name, else the address dialed.
			host := pr.In.Host
			if host == "" {
				host = sni
			}
			if host == "" {
				host, _, _ = net.SplitHostPort(target) // target comes from SO_ORIGINAL_DST, always host:port
			}
			destination := &url.URL{Scheme: scheme, Host: withPort(host, scheme, port), Path: pr.In.URL.Path, RawPath: pr.In.URL.RawPath, RawQuery: pr.In.URL.RawQuery}
			if ren.HasPlaceholder(pr.In) {
				pr.Out.Header.Set("X-Ren-Target", destination.String())
				pr.Out.URL = &url.URL{Scheme: f.cfg.Egress.Scheme, Host: f.cfg.Egress.Host, Path: "/"}
				pr.Out.Host = f.cfg.Egress.Host
				return
			}
			pr.Out.URL = destination
			pr.Out.Host = pr.In.Host
		},
		Transport: roundTripper(func(req *http.Request) (*http.Response, error) {
			if req.Header.Get("X-Ren-Target") != "" {
				if f.resume.resumed() {
					f.cfg.Logger.Info("forward: the sandbox resumed; new connections to the egress")
					f.toEgress.CloseIdleConnections()
				}
				return f.toEgress.RoundTrip(req)
			}
			return toTarget.RoundTrip(req)
		}),
		FlushInterval: -1,
		ErrorLog:      slog.NewLogLogger(f.cfg.Logger.Handler(), slog.LevelWarn),
	}
	// A hijacked connection (a WebSocket) belongs to its handler until it returns.
	var active sync.WaitGroup
	server := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			active.Add(1)
			defer active.Done()
			handler.ServeHTTP(w, r)
		}),
		ReadHeaderTimeout: f.cfg.FirstBytesWait,
	}
	_ = http2.ConfigureServer(server, &http2.Server{}) // zero config never errors
	closed := make(chan struct{})
	var once sync.Once
	server.ConnState = func(_ net.Conn, state http.ConnState) {
		switch state {
		case http.StateClosed:
			once.Do(func() { close(closed) })
		case http.StateHijacked:
			go func() {
				active.Wait()
				once.Do(func() { close(closed) })
			}()
		}
	}
	ln := &oneConnListener{conn: conn, done: make(chan struct{})}
	go func() { _ = server.Serve(ln) }() // Serve ends when ln closes below
	<-closed
	_ = ln.Close()
}

// withPort adds the connection's port when Host has none and it is not the default.
func withPort(host, scheme, port string) string {
	if _, _, err := net.SplitHostPort(host); err == nil {
		return host
	}
	if (scheme == "https" && port == "443") || (scheme == "http" && port == "80") {
		return host
	}
	return net.JoinHostPort(strings.Trim(host, "[]"), port)
}

type roundTripper func(*http.Request) (*http.Response, error)

func (r roundTripper) RoundTrip(req *http.Request) (*http.Response, error) { return r(req) }

// peekedConn reads through r, which holds the bytes already peeked.
type peekedConn struct {
	net.Conn
	r io.Reader
}

func (c *peekedConn) Read(p []byte) (int, error) { return c.r.Read(p) }

// CloseWrite half-closes the connection underneath.
func (c *peekedConn) CloseWrite() error {
	if half, ok := c.Conn.(interface{ CloseWrite() error }); ok {
		return half.CloseWrite()
	}
	return nil
}

// oneConnListener hands one connection to http.Server.Serve.
type oneConnListener struct {
	conn net.Conn
	once sync.Once
	done chan struct{}
	used bool
	mu   sync.Mutex
}

func (l *oneConnListener) Accept() (net.Conn, error) {
	l.mu.Lock()
	if !l.used {
		l.used = true
		l.mu.Unlock()
		return l.conn, nil
	}
	l.mu.Unlock()
	<-l.done
	return nil, net.ErrClosed
}

func (l *oneConnListener) Close() error {
	l.once.Do(func() { close(l.done) })
	return nil
}

func (l *oneConnListener) Addr() net.Addr { return l.conn.LocalAddr() }
