package proxy

import (
	"crypto/tls"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"

	"github.com/ironsh/iron-proxy/internal/ren"
	"github.com/ironsh/iron-proxy/internal/transform"
)

// Ren: fork change 15. The forward entry takes the credential requests that
// a sandbox's forwarder sends with X-Ren-Target. The sandbox's provider adds
// X-Ren-Login outside the sandbox: the proxy login of the sandbox.
const (
	loginHeader  = "X-Ren-Login"
	targetHeader = "X-Ren-Target"
)

// handleForward removes both headers before any other step, checks the login
// as a tunnel's login is checked, and serves the request as if it came
// through a tunnel of that login to its target.
func (p *Proxy) handleForward(w http.ResponseWriter, r *http.Request) {
	logins := r.Header.Values(loginHeader)
	targets := r.Header.Values(targetHeader)
	r.Header.Del(loginHeader)
	r.Header.Del(targetHeader)

	// The provider replaces a header that the sandbox sends, so two values
	// come only from a bug or a change at the provider.
	if len(logins) != 1 {
		p.writeResponse(w, ren.Deny("unknown_workload", ""))
		return
	}
	login, password, ok := strings.Cut(logins[0], ":")
	if !ok || login == "" || password == "" {
		p.writeResponse(w, ren.Deny("unknown_workload", ""))
		return
	}
	if _, err := p.ren.Authenticate(r.Context(), login, password, r.RemoteAddr); err != nil {
		p.logger.Info("ren refused a forward login", slog.String("remote_addr", r.RemoteAddr), slog.String("error", err.Error()))
		// Ren did not answer and the egress keeps no answer for the login:
		// say so, as a resolve does, not that the login is unknown.
		if errors.Is(err, ren.ErrUnavailable) {
			p.writeResponse(w, ren.Deny("unavailable", ""))
			return
		}
		p.writeResponse(w, ren.Deny("unknown_workload", ""))
		return
	}

	if len(targets) != 1 {
		http.Error(w, "one X-Ren-Target is required", http.StatusBadRequest)
		return
	}
	target, err := url.Parse(targets[0])
	if err != nil || (target.Scheme != "https" && target.Scheme != "http") || target.Hostname() == "" || target.User != nil {
		http.Error(w, "X-Ren-Target is not an http or https URL", http.StatusBadRequest)
		return
	}
	port := target.Port()
	if port == "" {
		port = map[string]string{"https": "443", "http": "80"}[target.Scheme]
	}

	r.Host = target.Host
	r.URL = &url.URL{Path: target.Path, RawPath: target.RawPath, RawQuery: target.RawQuery}
	// handleHTTP takes the scheme and the SNI from the TLS state: here they
	// are the target's, not the entry's.
	r.TLS = nil
	if target.Scheme == "https" {
		r.TLS = &tls.ConnectionState{ServerName: target.Hostname()}
	}
	// Only credential requests use the egress. The forwarder sends the other
	// requests to their targets, so one here comes from a program that called
	// the entry itself.
	if !ren.HasPlaceholder(r) {
		p.writeResponse(w, ren.Deny("no_placeholder", ""))
		return
	}
	p.handleHTTP(w, r, &transform.TunnelInfo{Target: net.JoinHostPort(target.Hostname(), port), ProxyLogin: login})
}
