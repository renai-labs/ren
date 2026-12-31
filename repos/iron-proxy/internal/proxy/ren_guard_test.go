package proxy

import (
	"bufio"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/tls"
	"crypto/x509"
	"encoding/base64"
	"encoding/pem"
	"fmt"
	"io"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/ironsh/iron-proxy/internal/dnsguard"
	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/transform"
	"github.com/miekg/dns"
	"github.com/stretchr/testify/require"
)

// guardedHosts are all this machine: as addresses, and as names that the test's DNS server answers.
var guardedHosts = []string{
	"127.0.0.1", "0.0.0.0", "::1", "::", "::1%1", "::ffff:127.0.0.1%1",
	"loopback4.test", "unspecified4.test", "loopback6.test", "unspecified6.test",
}

// guardedIPv6 are the hosts that only a machine with an IPv6 loopback reaches.
var guardedIPv6 = []string{"::1", "::", "::1%1", "loopback6.test", "unspecified6.test"}

func guardResolver(t *testing.T) *net.Resolver {
	t.Helper()
	records := map[string]string{
		"loopback4.test.": "127.0.0.1", "unspecified4.test.": "0.0.0.0",
		"loopback6.test.": "::1", "unspecified6.test.": "::",
	}
	conn, err := net.ListenPacket("udp", "127.0.0.1:0")
	require.NoError(t, err)
	server := &dns.Server{PacketConn: conn, Handler: dns.HandlerFunc(func(w dns.ResponseWriter, m *dns.Msg) {
		reply := new(dns.Msg).SetReply(m)
		ip := net.ParseIP(records[m.Question[0].Name])
		header := dns.RR_Header{Name: m.Question[0].Name, Rrtype: m.Question[0].Qtype, Class: dns.ClassINET}
		if m.Question[0].Qtype == dns.TypeA && ip.To4() != nil {
			reply.Answer = []dns.RR{&dns.A{Hdr: header, A: ip}}
		}
		if m.Question[0].Qtype == dns.TypeAAAA && ip.To4() == nil {
			reply.Answer = []dns.RR{&dns.AAAA{Hdr: header, AAAA: ip}}
		}
		_ = w.WriteMsg(reply) // the lookup reports a lost answer
	})}
	go func() { _ = server.ActivateAndServe() }() // ends with the shutdown below
	t.Cleanup(func() { _ = server.Shutdown() })
	return &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, _, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, "udp", conn.LocalAddr().String())
	}}
}

func guardRen(t *testing.T) *ren.Client {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber: big.NewInt(1), IPAddresses: []net.IP{net.IPv4(127, 0, 0, 1)},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().Add(time.Hour),
		IsCA: true, BasicConstraintsValid: true, KeyUsage: x509.KeyUsageCertSign | x509.KeyUsageDigitalSignature,
	}
	der, err := x509.CreateCertificate(rand.Reader, template, template, &key.PublicKey, key)
	require.NoError(t, err)
	keyDER, err := x509.MarshalECPrivateKey(key)
	require.NoError(t, err)
	certFile, keyFile := filepath.Join(t.TempDir(), "cert.pem"), filepath.Join(t.TempDir(), "key.pem")
	require.NoError(t, os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600))
	require.NoError(t, os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600))
	hook := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, `{"ok":true,"allow":true,"workload":"brain:brn_1:1","inject":[{"op":"setHeader","name":"Authorization","value":"Bearer real"}]}`) // the egress reports a hook that does not answer
	}))
	hook.TLS = &tls.Config{Certificates: []tls.Certificate{{Certificate: [][]byte{der}, PrivateKey: key}}}
	hook.StartTLS()
	t.Cleanup(hook.Close)
	client, err := ren.New(ren.Config{Hook: hook.URL, CACert: certFile, Cert: certFile, Key: keyFile, ControlListen: "127.0.0.1:0"}, testLogger())
	require.NoError(t, err)
	return client
}

// Ren: fork change 20. Each way in dials through the guard, after DNS.
func TestUpstreamDenyGuard_EveryWayIn(t *testing.T) {
	authorization := "Proxy-Authorization: Basic " + base64.StdEncoding.EncodeToString([]byte("ren-a:secret")) + "\r\n"

	var reached atomic.Int32
	inside := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.Header().Set("Connection", "close") }),
		ConnState: func(_ net.Conn, state http.ConnState) {
			if state == http.StateNew {
				reached.Add(1)
			}
		},
	}
	ln4, err := net.Listen("tcp4", "127.0.0.1:0")
	require.NoError(t, err)
	port := strconv.Itoa(ln4.Addr().(*net.TCPAddr).Port)
	t.Cleanup(func() {
		_ = inside.Close()
		_ = ln4.Close() // the server closes only a listener that it began to serve
	})
	go func() { _ = inside.Serve(ln4) }() // ends with the cleanup above
	ln6, noIPv6 := net.Listen("tcp6", "[::1]:"+port)
	if noIPv6 == nil {
		t.Cleanup(func() { _ = ln6.Close() })
		go func() { _ = inside.Serve(ln6) }() // as above
	}

	inURL := func(host string) string {
		if strings.Contains(host, ":") {
			return (&url.URL{Host: "[" + host + "]:" + port}).String()[len("//"):]
		}
		return net.JoinHostPort(host, port)
	}
	tunnel := func(t *testing.T, p *Proxy) (net.Conn, *bufio.Reader) {
		client, server := net.Pipe()
		t.Cleanup(func() { _ = client.Close() })
		require.NoError(t, client.SetDeadline(time.Now().Add(5*time.Second)))
		go p.handleTunnel(server)
		return client, bufio.NewReader(client)
	}
	// ask sends one request and waits for its answer, or for the end of the connection.
	ask := func(conn net.Conn, r *bufio.Reader, request string) {
		_, _ = io.WriteString(conn, request) // a refused request may close the connection; the count below is the result
		if resp, err := http.ReadResponse(r, nil); err == nil {
			_ = resp.Body.Close() // as above
		}
	}
	connect := func(t *testing.T, p *Proxy, target string) (net.Conn, *bufio.Reader, bool) {
		conn, r := tunnel(t, p)
		_, err := fmt.Fprintf(conn, "CONNECT %s HTTP/1.1\r\nHost: %s\r\n%s\r\n", target, target, authorization)
		require.NoError(t, err)
		resp, err := http.ReadResponse(r, &http.Request{Method: http.MethodConnect})
		return conn, r, err == nil && resp.StatusCode == http.StatusOK
	}
	ways := []struct {
		name string
		// skips says which hosts cannot be written in this way.
		skips func(host string) bool
		send  func(t *testing.T, p *Proxy, host string)
	}{
		{name: "plain", send: func(t *testing.T, p *Proxy, host string) {
			conn, r := tunnel(t, p)
			ask(conn, r, fmt.Sprintf("GET http://%s/ HTTP/1.1\r\nHost: x\r\n%s\r\n", inURL(host), authorization))
		}},
		{name: "WebSocket", send: func(t *testing.T, p *Proxy, host string) {
			conn, r := tunnel(t, p)
			ask(conn, r, fmt.Sprintf("GET http://%s/ HTTP/1.1\r\nHost: x\r\n%sConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n", inURL(host), authorization))
		}},
		{name: "CONNECT", skips: func(host string) bool { return strings.Contains(host, "%") }, send: func(t *testing.T, p *Proxy, host string) {
			conn, r, open := connect(t, p, inURL(host))
			require.True(t, open)
			ask(conn, r, fmt.Sprintf("GET / HTTP/1.1\r\nHost: %s\r\n\r\n", inURL(host)))
		}},
		{name: "SOCKS5", send: func(t *testing.T, p *Proxy, host string) {
			conn, r := tunnel(t, p)
			number, err := strconv.Atoi(port)
			require.NoError(t, err)
			for _, step := range []struct {
				send   string
				answer int
			}{
				{"\x05\x01\x02", 2},
				{"\x01\x05ren-a\x06secret", 2},
				{"\x05\x01\x00\x03" + string(rune(len(host))) + host + string([]byte{byte(number >> 8), byte(number)}), 10},
			} {
				_, err := io.WriteString(conn, step.send)
				require.NoError(t, err)
				_, err = io.ReadFull(r, make([]byte, step.answer))
				require.NoError(t, err)
			}
			ask(conn, r, fmt.Sprintf("GET / HTTP/1.1\r\nHost: %s\r\n\r\n", net.JoinHostPort(host, port)))
		}},
		{name: "TLS passthrough", skips: func(host string) bool { return !strings.HasSuffix(host, ".test") }, send: func(t *testing.T, p *Proxy, host string) {
			conn, _, open := connect(t, p, host+":443")
			require.True(t, open)
			require.Error(t, tls.Client(conn, &tls.Config{ServerName: host}).Handshake()) // the service speaks no TLS
		}},
		{name: "forward entry", skips: func(host string) bool { return strings.Contains(host, "%") }, send: func(_ *testing.T, p *Proxy, host string) {
			req := httptest.NewRequest(http.MethodGet, "https://egress.ren.test/", nil)
			req.Header.Set("X-Ren-Login", "ren-a:secret")
			req.Header.Set("X-Ren-Target", "http://"+inURL(host)+"/")
			req.Header.Set("Authorization", "Bearer ren:KEY")
			p.handleForward(httptest.NewRecorder(), req)
		}},
	}
	for _, deny := range []struct {
		name  string
		cidrs []string
		want  int32
	}{
		{"nothing denied", []string{}, 1},
		{"the default list", dnsguard.DefaultDenyCIDRs, 0},
	} {
		guard, err := dnsguard.New(deny.cidrs)
		require.NoError(t, err)
		p := New(Options{
			HTTPAddr: "127.0.0.1:0",
			Pipeline: transform.NewPipelineHolder(transform.NewPipeline(nil, transform.BodyLimits{}, testLogger())),
			Logger:   testLogger(),
			Resolver: guardResolver(t),
			Guard:    guard,
			Ren:      guardRen(t),
			PassthroughHosts: []string{
				"loopback4.test", "unspecified4.test", "loopback6.test", "unspecified6.test",
			},
		})
		p.sniUpstreamPort = port
		t.Cleanup(p.transport.CloseIdleConnections)
		for _, way := range ways {
			for _, host := range guardedHosts {
				if way.skips != nil && way.skips(host) {
					continue
				}
				t.Run(deny.name+"/"+way.name+"/"+host, func(t *testing.T) {
					if noIPv6 != nil && slices.Contains(guardedIPv6, host) {
						t.Skipf("no IPv6 loopback: %v", noIPv6)
					}
					reached.Store(0)
					way.send(t, p, host)
					require.Equal(t, deny.want, reached.Load(), "connections to this machine")
				})
			}
		}
	}
}
