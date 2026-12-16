// Package forward is the forwarder that runs in a sandbox (Ren fork
// change 16). nf_tables sends the sandbox's outbound TCP to it. It sends each
// credential request (one with a ren: placeholder) to the egress's forward
// entry, and every other request and connection to its target.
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
	// Egress is the URL of the egress's forward entry. The sandbox's
	// provider adds the sandbox's login to the requests to its host.
	Egress *url.URL
	// Certs signs the certificates the forwarder shows to programs, with a CA
	// that only this sandbox trusts.
	Certs *certcache.Cache
	// Bundle is the trust bundle for targets and the egress. The provider can
	// add its own CA to it at a start and at each resume.
	Bundle string
	// Hosts is the decrypt list file. Ren writes it; the forwarder reads it
	// again when it changes.
	Hosts string
	// Target says where a redirected connection was going (SO_ORIGINAL_DST).
	Target func(net.Conn) (string, error)
	// Wait is how long the forwarder waits for a program's first bytes on a
	// port that it reads (default 60s). A program sends its first request
	// up to seconds after it connects.
	Wait time.Duration
	// Wall reads the wall clock without its monotonic reading (default
	// time.Now). Tests move it.
	Wall   func() time.Time
	Logger *slog.Logger
}

// Forwarder decides per connection, then per request, where it goes.
type Forwarder struct {
	cfg     Config
	trust   *trust
	egress  *transports
	list    *listFile
	learned *learned
	resume  *resumeCheck
}

// New builds a forwarder.
func New(cfg Config) *Forwarder {
	if cfg.Wait == 0 {
		cfg.Wait = 60 * time.Second
	}
	if cfg.Wall == nil {
		cfg.Wall = func() time.Time { return time.Now().Round(0) }
	}
	t := &trust{path: cfg.Bundle}
	return &Forwarder{
		cfg:     cfg,
		trust:   t,
		list:    &listFile{path: cfg.Hosts, logger: cfg.Logger},
		learned: &learned{logger: cfg.Logger, hosts: map[string]struct{}{}},
		resume:  &resumeCheck{wall: cfg.Wall},
		egress: &transports{trust: t, build: func(pool *x509.CertPool) *http.Transport {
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

// methods are the HTTP methods that the forwarder reads as HTTP, each with
// the space that follows it.
var methods = []string{"GET ", "POST ", "PUT ", "HEAD ", "DELETE ", "OPTIONS ", "PATCH ", "CONNECT ", "TRACE "}

// handle decides by the destination port first. It reads only ports 80, 443
// and the ports that the decrypt list names, and copies every other port at
// once without reading.
func (f *Forwarder) handle(conn net.Conn) {
	defer conn.Close()
	target, err := f.cfg.Target(conn)
	// A connection to the forwarder's own address was not redirected: a
	// program, or a caller from outside the sandbox, dialed it.
	if err != nil || target == conn.LocalAddr().String() {
		return
	}
	_, portText, _ := net.SplitHostPort(target) // target comes from SO_ORIGINAL_DST, always host:port
	port, _ := strconv.Atoi(portText)
	list := f.list.current()
	if port != 80 && port != 443 && !slices.Contains(list.Ports, port) {
		f.pipe(conn, target)
		return
	}

	reader := bufio.NewReader(conn)
	_ = conn.SetReadDeadline(time.Now().Add(f.cfg.Wait)) // a failed deadline only makes the reads wait longer
	first, err := reader.Peek(1)
	if err != nil {
		_ = conn.SetReadDeadline(time.Time{}) // as above
		// The program sent nothing in time: the server may speak first.
		if isTimeout(err) {
			f.pipe(conn, target)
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
		f.pipe(peeked, target)
	default:
		_ = conn.SetReadDeadline(time.Time{})
		f.pipe(peeked, target)
	}
}

// serveTLS decrypts a TLS connection only when its host is in the decrypt
// set and the program offers HTTP; it copies every other one.
func (f *Forwarder) serveTLS(conn *peekedConn, reader *bufio.Reader, target string, list List) {
	hello, raw, err := peekHello(conn)
	_ = conn.SetReadDeadline(time.Time{}) // a failed deadline only makes the reads wait longer
	replay := &peekedConn{Conn: conn.Conn, r: io.MultiReader(bytes.NewReader(raw), reader)}
	offersHTTP := len(hello.protos) == 0 || slices.Contains(hello.protos, "h2") || slices.Contains(hello.protos, "http/1.1")
	if err != nil || hello.sni == "" || !offersHTTP || !f.decrypts(hello.sni, hello.client, list) {
		f.pipe(replay, target)
		return
	}
	cert, err := f.cfg.Certs.GetOrCreate(hello.sni)
	if err != nil {
		f.cfg.Logger.Warn("forward: no certificate", slog.String("sni", hello.sni), slog.String("error", err.Error()))
		return
	}
	plain := tls.Server(replay, &tls.Config{Certificates: []tls.Certificate{*cert}, NextProtos: []string{"h2", "http/1.1"}})
	ctx, cancel := context.WithTimeout(context.Background(), f.cfg.Wait)
	defer cancel()
	if err := plain.HandshakeContext(ctx); err != nil {
		if refused(err) {
			f.learned.add(strings.ToLower(hello.sni), hello.client, "the program refused the forwarder's certificate")
		}
		return
	}
	if plain.ConnectionState().NegotiatedProtocol == "h2" {
		f.serveHTTP(plain, "https", target, hello.sni)
		return
	}
	inner := bufio.NewReader(plain)
	_ = plain.SetReadDeadline(time.Now().Add(f.cfg.Wait)) // as above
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
	f.pipeTLS(opened, target, hello.sni, plain.ConnectionState().NegotiatedProtocol)
}

// isHTTP reads the fewest bytes that say whether the stream starts with an
// HTTP method and a space. It stops when no method can match. After a
// timeout the bytes read so far are not HTTP.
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

// refused says whether a handshake failed because the program does not trust
// the forwarder's certificate: an alert that says so, a close during the
// handshake, or a record the forwarder cannot read. OpenSSL sends its alert
// before it encrypts its records, so the forwarder sees a bad record MAC.
func refused(err error) bool {
	var opErr *net.OpError
	if errors.As(err, &opErr) && opErr.Op == "remote error" {
		switch opErr.Err.Error() {
		case "tls: unknown certificate authority", "tls: bad certificate", "tls: unknown certificate":
			return true
		}
		return false
	}
	if errors.As(err, &opErr) && opErr.Op == "local error" {
		return opErr.Err.Error() == "tls: bad record MAC"
	}
	return errors.Is(err, io.EOF) || errors.Is(err, io.ErrUnexpectedEOF) || errors.Is(err, syscall.ECONNRESET)
}

func isTimeout(err error) bool {
	return errors.Is(err, os.ErrDeadlineExceeded)
}

// pipe copies bytes both ways between conn and its target.
func (f *Forwarder) pipe(conn net.Conn, target string) {
	upstream, err := net.DialTimeout("tcp", target, 30*time.Second)
	if err != nil {
		return
	}
	copyBoth(conn, upstream)
}

// pipeTLS opens TLS to the target for a decrypted connection that does not
// speak HTTP, and copies the plain bytes both ways.
func (f *Forwarder) pipeTLS(conn net.Conn, target, sni, proto string) {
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

// upstreamTLS is the TLS config for a target. A target that asks for a
// client certificate gets none, and the forwarder stops decrypting sni: only
// the program has the certificate.
func (f *Forwarder) upstreamTLS(pool *x509.CertPool, serverName, sni string) *tls.Config {
	return &tls.Config{
		RootCAs:    pool,
		ServerName: serverName,
		MinVersion: tls.VersionTLS12,
		GetClientCertificate: func(*tls.CertificateRequestInfo) (*tls.Certificate, error) {
			f.learned.add(strings.ToLower(sni), anyClient, "the target asked for a client certificate")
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

// serveHTTP serves the requests of one connection. A plain request goes to
// the connection's target address; a credential request goes to the egress.
// sni names the host that the forwarder stops decrypting when the target
// asks for a client certificate.
func (f *Forwarder) serveHTTP(conn net.Conn, scheme, target, sni string) {
	_, port, _ := net.SplitHostPort(target) // target comes from SO_ORIGINAL_DST, always host:port
	direct := &transports{trust: f.trust, build: func(pool *x509.CertPool) *http.Transport {
		return &http.Transport{
			DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
				return (&net.Dialer{Timeout: 30 * time.Second}).DialContext(ctx, "tcp", target)
			},
			// The transport sets the server name of each request.
			TLSClientConfig:   f.upstreamTLS(pool, "", sni),
			ForceAttemptHTTP2: true,
		}
	}}
	defer direct.CloseIdleConnections()
	handler := &httputil.ReverseProxy{
		Rewrite: func(pr *httputil.ProxyRequest) {
			for name := range pr.Out.Header {
				if strings.HasPrefix(strings.ToLower(name), "x-ren-") {
					pr.Out.Header.Del(name)
				}
			}
			destination := &url.URL{Scheme: scheme, Host: withPort(pr.In.Host, scheme, port), Path: pr.In.URL.Path, RawPath: pr.In.URL.RawPath, RawQuery: pr.In.URL.RawQuery}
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
					f.egress.CloseIdleConnections()
				}
				return f.egress.RoundTrip(req)
			}
			return direct.RoundTrip(req)
		}),
		FlushInterval: -1,
		ErrorLog:      slog.NewLogLogger(f.cfg.Logger.Handler(), slog.LevelWarn),
	}
	// A hijacked connection (a WebSocket) belongs to its handler until the
	// handler returns.
	var active sync.WaitGroup
	server := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			active.Add(1)
			defer active.Done()
			handler.ServeHTTP(w, r)
		}),
		ReadHeaderTimeout: f.cfg.Wait,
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

// withPort keeps the Host header's host and adds the connection's port when
// the header has none and the port is not the scheme's default.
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

// CloseWrite ends the write side of the connection underneath, so a copy
// can tell the program that the target is done.
func (c *peekedConn) CloseWrite() error {
	if half, ok := c.Conn.(interface{ CloseWrite() error }); ok {
		return half.CloseWrite()
	}
	return nil
}

// oneConnListener gives one connection to http.Server.Serve, then blocks
// until it is closed.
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
