package proxy

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/transform"
	"github.com/stretchr/testify/require"
)

// Ren: when Ren does not answer and the egress keeps no answer for the login,
// the forward entry says that Ren is unavailable, as a resolve does, not that
// the login is unknown (fork change 15).
func TestForwardEntry_RenUnavailable(t *testing.T) {
	dir := t.TempDir()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	require.NoError(t, err)
	template := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "egress"},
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
	certFile, keyFile := filepath.Join(dir, "cert.pem"), filepath.Join(dir, "key.pem")
	require.NoError(t, os.WriteFile(certFile, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600))
	require.NoError(t, os.WriteFile(keyFile, pem.EncodeToMemory(&pem.Block{Type: "EC PRIVATE KEY", Bytes: keyDER}), 0o600))

	// Nothing answers at the hook's address.
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	hook := "https://" + ln.Addr().String()
	require.NoError(t, ln.Close())
	client, err := ren.New(ren.Config{Hook: hook, CACert: certFile, Cert: certFile, Key: keyFile, ControlListen: "127.0.0.1:0"}, testLogger())
	require.NoError(t, err)
	p := New(Options{
		HTTPAddr: "127.0.0.1:0",
		Pipeline: transform.NewPipelineHolder(transform.NewPipeline(nil, transform.BodyLimits{}, testLogger())),
		Logger:   testLogger(),
		Ren:      client,
	})

	req := httptest.NewRequest(http.MethodGet, "https://egress.ren.test/", nil)
	req.Header.Set("X-Ren-Login", "ren-a:secret")
	req.Header.Set("X-Ren-Target", "https://api.example.com/v1")
	req.Header.Set("Authorization", "Bearer ren:KEY")
	recorder := httptest.NewRecorder()
	p.handleForward(recorder, req)
	require.Equal(t, http.StatusForbidden, recorder.Code)
	require.Contains(t, recorder.Body.String(), "ren_unavailable")
}
