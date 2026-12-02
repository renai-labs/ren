package proxy

import (
	"bufio"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/ironsh/iron-proxy/internal/transform"
	"github.com/stretchr/testify/require"
)

// Ren: a response of unknown length that is not SSE, such as an RPC stream,
// reaches the client as the upstream writes it (fork change 13).
func TestHTTPProxy_UnknownLengthStreamIsFlushed(t *testing.T) {
	release := make(chan struct{})
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = fmt.Fprint(w, "{\"type\":\"ping\"}\n") // a write error ends the test's read, which the test reports
		w.(http.Flusher).Flush()
		<-release
		_, _ = fmt.Fprint(w, "{\"type\":\"exit\"}\n") // as above
	}))
	defer upstream.Close()
	defer close(release)

	_, httpAddr, _, _ := startProxy(t)

	req, err := http.NewRequest("POST", fmt.Sprintf("http://%s/v1/rpc", httpAddr), nil)
	require.NoError(t, err)
	req.Host = upstream.Listener.Addr().String()

	// Without a flush the headers wait in the proxy too, so the request is
	// inside the timed part.
	line := make(chan string, 1)
	go func() {
		resp, err := http.DefaultClient.Do(req)
		if err != nil {
			line <- err.Error()
			return
		}
		defer resp.Body.Close()
		read, _ := bufio.NewReader(resp.Body).ReadString('\n') // an error leaves the line empty, which the test reports
		line <- read
	}()
	select {
	case got := <-line:
		require.Equal(t, "{\"type\":\"ping\"}\n", got)
	case <-time.After(2 * time.Second):
		t.Fatal("the first line did not reach the client while the stream stayed open")
	}
}

// Ren: a broken upstream body aborts the response; a whole one ends cleanly (fork change 14).
func TestHTTPProxy_UpstreamBodyBreakAbortsResponse(t *testing.T) {
	cases := []struct {
		name        string
		contentType string
		whole       bool
	}{
		{name: "sse whole", contentType: "text/event-stream", whole: true},
		{name: "sse broken", contentType: "text/event-stream"},
		{name: "stream whole", contentType: "application/octet-stream", whole: true},
		{name: "stream broken", contentType: "application/octet-stream"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				conn, buf, err := w.(http.Hijacker).Hijack()
				if err != nil {
					return
				}
				defer conn.Close()
				_, _ = fmt.Fprintf(buf, "HTTP/1.1 200 OK\r\nContent-Type: %s\r\nTransfer-Encoding: chunked\r\n\r\n", tc.contentType)
				_, _ = fmt.Fprintf(buf, "%x\r\n%s\r\n", len("data: event1\n\n"), "data: event1\n\n")
				if tc.whole {
					_, _ = fmt.Fprint(buf, "0\r\n\r\n")
				}
				_ = buf.Flush()
			}))
			defer upstream.Close()

			pipeline := transform.NewPipeline(nil, transform.BodyLimits{}, testLogger())
			audited := make(chan transform.PipelineResult, 1)
			pipeline.SetAuditFunc(func(r *transform.PipelineResult) { audited <- *r })
			p := New(Options{
				HTTPAddr: "127.0.0.1:0",
				Pipeline: transform.NewPipelineHolder(pipeline),
				Logger:   testLogger(),
			})
			ln, err := net.Listen("tcp", "127.0.0.1:0")
			require.NoError(t, err)
			go func() { _ = p.httpServer.Serve(ln) }()
			t.Cleanup(func() { _ = p.httpServer.Close() })

			req, err := http.NewRequest("GET", fmt.Sprintf("http://%s/events", ln.Addr().String()), nil)
			require.NoError(t, err)
			req.Host = upstream.Listener.Addr().String()

			resp, err := http.DefaultClient.Do(req)
			require.NoError(t, err)
			defer resp.Body.Close()

			body, err := io.ReadAll(resp.Body)
			require.Equal(t, "data: event1\n\n", string(body))
			select {
			case r := <-audited:
				if tc.whole {
					require.NoError(t, err)
					require.NoError(t, r.Err)
				} else {
					require.Error(t, err)
					require.ErrorIs(t, r.Err, io.ErrUnexpectedEOF)
				}
				require.False(t, r.ClientCanceled)
			case <-time.After(5 * time.Second):
				t.Fatal("audit never fired")
			}
		})
	}
}
