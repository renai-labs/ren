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

// Ren: fork change 15. E2B adds X-Ren-Login outside the sandbox; the forwarder sets X-Ren-Target.
const (
	loginHeader  = "X-Ren-Login"
	targetHeader = "X-Ren-Target"
)

// handleForward serves a request as a tunnelled request of the login to X-Ren-Target.
func (p *Proxy) handleForward(w http.ResponseWriter, r *http.Request) {
	logins := r.Header.Values(loginHeader)
	targets := r.Header.Values(targetHeader)
	r.Header.Del(loginHeader)
	r.Header.Del(targetHeader)

	// The provider replaces the sandbox's header, so two values mean a provider bug.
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
		// Say that Ren is down, as a resolve does.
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
	// handleHTTP takes the scheme and SNI from the TLS state: the target's here.
	r.TLS = nil
	if target.Scheme == "https" {
		r.TLS = &tls.ConnectionState{ServerName: target.Hostname()}
	}
	// The forwarder sends other requests to their targets; this one called the entry itself.
	if !ren.HasPlaceholder(r) {
		p.writeResponse(w, ren.Deny("no_placeholder", ""))
		return
	}
	p.handleHTTP(w, r, &transform.TunnelInfo{Target: net.JoinHostPort(target.Hostname(), port), ProxyLogin: login})
}
