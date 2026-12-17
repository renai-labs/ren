package forward

import (
	"crypto/x509"
	"errors"
	"net/http"
	"os"
	"sync"
	"time"
)

// trust reads the bundle again when it changes: E2B can write a new CA at a resume.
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

// trustedTransport builds a new transport when the bundle changes.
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

// resumeJump: a pause stops the monotonic clock, and the provider resets the wall clock at the resume.
const resumeJump = 500 * time.Millisecond

// resumeCheck reports a resume, after which kept egress connections are dead.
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
