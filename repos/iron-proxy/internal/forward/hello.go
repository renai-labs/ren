package forward

import (
	"bytes"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net"
)

// maxHelloBytes caps the bytes kept while the forwarder reads a ClientHello.
const maxHelloBytes = 16 * 1024

var errHelloRead = errors.New("client hello read")

// hello is what the forwarder needs from a ClientHello.
type hello struct {
	sni    string
	protos []string
	// fingerprint names the program's TLS stack: the same library with the
	// same settings sends the same lists in each ClientHello.
	fingerprint string
}

// fingerprintOf hashes the lists of a ClientHello that a TLS library sets:
// cipher suites, curves, signature schemes and versions. GREASE values, which
// BoringSSL picks at random, are left out.
func fingerprintOf(info *tls.ClientHelloInfo) string {
	var parts []string
	add := func(values ...uint16) {
		var kept []string
		for _, value := range values {
			if value&0x0f0f != 0x0a0a {
				kept = append(kept, fmt.Sprint(value))
			}
		}
		parts = append(parts, fmt.Sprint(kept))
	}
	add(info.CipherSuites...)
	curves := make([]uint16, len(info.SupportedCurves))
	for i, curve := range info.SupportedCurves {
		curves[i] = uint16(curve)
	}
	add(curves...)
	schemes := make([]uint16, len(info.SignatureSchemes))
	for i, scheme := range info.SignatureSchemes {
		schemes[i] = uint16(scheme)
	}
	add(schemes...)
	add(info.SupportedVersions...)
	sum := sha256.Sum256([]byte(fmt.Sprint(parts)))
	return hex.EncodeToString(sum[:8])
}

// peekHello reads a TLS ClientHello from conn with crypto/tls, and returns
// its host name, its ALPN protocols and the bytes it read, so the caller can
// replay them. It writes nothing to conn. The caller sets the read deadline.
func peekHello(conn net.Conn) (hello, []byte, error) {
	rec := &recordingConn{Conn: conn}
	var found hello
	var called bool
	server := tls.Server(rec, &tls.Config{
		GetConfigForClient: func(info *tls.ClientHelloInfo) (*tls.Config, error) {
			found = hello{sni: info.ServerName, protos: info.SupportedProtos, fingerprint: fingerprintOf(info)}
			called = true
			return nil, errHelloRead
		},
	})
	err := server.Handshake()
	if !called {
		return hello{}, rec.buf.Bytes(), fmt.Errorf("no client hello: %w", err)
	}
	return found, rec.buf.Bytes(), nil
}

// recordingConn keeps every byte read from conn for a replay and discards
// every write, so the aborted handshake sends no alert to the program.
type recordingConn struct {
	net.Conn
	buf bytes.Buffer
}

func (c *recordingConn) Read(p []byte) (int, error) {
	if c.buf.Len() >= maxHelloBytes {
		return 0, io.ErrShortBuffer
	}
	n, err := c.Conn.Read(p)
	c.buf.Write(p[:n])
	return n, err
}

func (c *recordingConn) Write(p []byte) (int, error) { return len(p), nil }
