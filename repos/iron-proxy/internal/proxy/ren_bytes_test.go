package proxy

import (
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/ironsh/iron-proxy/internal/transform"
)

// Ren: fork change 18. The audit counts the body bytes each request sends and receives.

func startAuditedProxy(t *testing.T) (string, <-chan transform.PipelineResult) {
	t.Helper()
	pipeline := transform.NewPipeline(nil, transform.BodyLimits{}, testLogger())
	audits := make(chan transform.PipelineResult, 4)
	pipeline.SetAuditFunc(func(r *transform.PipelineResult) { audits <- *r })
	p := New(Options{
		HTTPAddr: "127.0.0.1:0",
		Pipeline: transform.NewPipelineHolder(pipeline),
		Logger:   testLogger(),
	})
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	go func() { _ = p.httpServer.Serve(ln) }()
	t.Cleanup(func() { _ = p.httpServer.Close() })
	return ln.Addr().String(), audits
}

func nextAudit(t *testing.T, audits <-chan transform.PipelineResult) transform.PipelineResult {
	t.Helper()
	select {
	case audit := <-audits:
		return audit
	case <-time.After(5 * time.Second):
		t.Fatal("no audit")
		return transform.PipelineResult{}
	}
}

func TestAuditCountsBodyBytes(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		_, _ = fmt.Fprintf(w, "echo: %s", body)
	}))
	defer upstream.Close()
	addr, audits := startAuditedProxy(t)

	req, err := http.NewRequest("POST", fmt.Sprintf("http://%s/echo", addr), strings.NewReader("request body"))
	require.NoError(t, err)
	req.Host = upstream.Listener.Addr().String()
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, "echo: request body", string(body))

	audit := nextAudit(t, audits)
	require.Equal(t, int64(len("request body")), audit.RequestBytes)
	require.Equal(t, int64(len("echo: request body")), audit.ResponseBytes)
}

func TestAuditCountsEventStreamBytes(t *testing.T) {
	const events = "data: one\n\ndata: two\n\n"
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		for _, event := range strings.SplitAfter(events, "\n\n")[:2] {
			_, _ = fmt.Fprint(w, event)
			w.(http.Flusher).Flush()
		}
	}))
	defer upstream.Close()
	addr, audits := startAuditedProxy(t)

	req, err := http.NewRequest("GET", fmt.Sprintf("http://%s/events", addr), nil)
	require.NoError(t, err)
	req.Host = upstream.Listener.Addr().String()
	resp, err := http.DefaultClient.Do(req)
	require.NoError(t, err)
	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	require.NoError(t, resp.Body.Close())
	require.Equal(t, events, string(body))

	audit := nextAudit(t, audits)
	require.Equal(t, int64(0), audit.RequestBytes)
	require.Equal(t, int64(len(events)), audit.ResponseBytes)
}

func TestAuditCountsWebSocketBytes(t *testing.T) {
	// The relay starts at the upstream's 101 answer, so it counts as received.
	const switching = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
	upstreamLn, err := net.Listen("tcp", "127.0.0.1:0")
	require.NoError(t, err)
	defer upstreamLn.Close()
	go func() {
		conn, err := upstreamLn.Accept()
		if err != nil {
			return
		}
		defer conn.Close()
		buf := make([]byte, 4096)
		_, _ = conn.Read(buf)
		_, _ = conn.Write([]byte(switching))
		n, _ := conn.Read(buf)
		_, _ = conn.Write([]byte("reply to " + string(buf[:n])))
	}()
	addr, audits := startAuditedProxy(t)

	conn, err := net.DialTimeout("tcp", addr, 5*time.Second)
	require.NoError(t, err)
	_, err = fmt.Fprintf(conn, "GET /ws HTTP/1.1\r\nHost: %s\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
		"Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n", upstreamLn.Addr())
	require.NoError(t, err)
	_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
	buf := make([]byte, 4096)
	n, err := conn.Read(buf)
	require.NoError(t, err)
	require.Contains(t, string(buf[:n]), "101")
	_, err = conn.Write([]byte("hello"))
	require.NoError(t, err)
	n, err = conn.Read(buf)
	require.NoError(t, err)
	require.Equal(t, "reply to hello", string(buf[:n]))
	require.NoError(t, conn.Close())

	audit := nextAudit(t, audits)
	require.Equal(t, int64(len("hello")), audit.RequestBytes)
	require.Equal(t, int64(len(switching)+len("reply to hello")), audit.ResponseBytes)
}
