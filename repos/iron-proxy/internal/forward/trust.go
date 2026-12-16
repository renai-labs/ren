package forward

import (
	"crypto/x509"
	"errors"
	"net/http"
	"os"
	"sync"
	"time"
)

// trust reads the trust bundle again when the file changes: a provider can
// write a new CA into the system bundle when a sandbox resumes (E2B does, on
// another node), and Go reads its system roots only once.
type trust struct {
	path string

	mu      sync.Mutex
	pool    *x509.CertPool
	modTime time.Time
	size    int64
}

func (t *trust) current() (*x509.CertPool, error) {
	info, err := os.Stat(t.path)
	if err != nil {
		return nil, err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.pool != nil && info.ModTime().Equal(t.modTime) && info.Size() == t.size {
		return t.pool, nil
	}
	pem, err := os.ReadFile(t.path)
	if err != nil {
		return nil, err
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return nil, errors.New("the trust bundle holds no certificate")
	}
	t.pool, t.modTime, t.size = pool, info.ModTime(), info.Size()
	return pool, nil
}

// trustedTransport keeps one transport for the current bundle, and builds a
// new one when the bundle changes.
type trustedTransport struct {
	trust *trust
	build func(*x509.CertPool) *http.Transport

	mu        sync.Mutex
	pool      *x509.CertPool
	transport *http.Transport
}

func (t *trustedTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	pool, err := t.trust.current()
	if err != nil {
		return nil, err
	}
	t.mu.Lock()
	if t.pool != pool {
		if t.transport != nil {
			t.transport.CloseIdleConnections()
		}
		t.pool, t.transport = pool, t.build(pool)
	}
	transport := t.transport
	t.mu.Unlock()
	return transport.RoundTrip(req)
}

func (t *trustedTransport) CloseIdleConnections() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.transport != nil {
		t.transport.CloseIdleConnections()
	}
}

// resumeJump is how far the wall clock must run ahead of the monotonic clock
// to mark a resume. A pause stops the monotonic clock; the provider sets the
// wall clock again at the resume.
const resumeJump = 500 * time.Millisecond

// resumeCheck sees that the sandbox resumed since the last check. The
// connections the forwarder kept to the egress are gone then: the first
// request on one would fail.
type resumeCheck struct {
	wall func() time.Time

	mu     sync.Mutex
	wallAt time.Time
	monoAt time.Time
}

func (r *resumeCheck) resumed() bool {
	mono, wall := time.Now(), r.wall()
	r.mu.Lock()
	defer r.mu.Unlock()
	jumped := !r.monoAt.IsZero() && wall.Sub(r.wallAt)-mono.Sub(r.monoAt) > resumeJump
	r.wallAt, r.monoAt = wall, mono
	return jumped
}
