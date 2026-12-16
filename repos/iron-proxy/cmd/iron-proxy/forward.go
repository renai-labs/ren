package main

import (
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"strconv"
	"time"

	"github.com/ironsh/iron-proxy/internal/certcache"
	"github.com/ironsh/iron-proxy/internal/forward"
)

// runForward runs the forwarder in a sandbox (Ren fork change 16).
func runForward(args []string) {
	fs := flag.NewFlagSet("forward", flag.ExitOnError)
	port := fs.Int("port", 15001, "port that nf_tables redirects outbound TCP to, on IPv4 and IPv6")
	egress := fs.String("egress", "", "URL of the egress's forward entry, for example https://egress.example.com")
	caCert := fs.String("ca-cert", "", "CA certificate that the sandbox's programs trust")
	caKey := fs.String("ca-key", "", "key of that CA")
	bundle := fs.String("bundle", "/etc/ssl/certs/ca-certificates.crt", "trust bundle for targets and the egress")
	decryptList := fs.String("decrypt-list", "", "decrypt list file that Ren writes")
	events := fs.String("events", "", "file where the forwarder appends one line per refusal it learns")
	if err := fs.Parse(args); err != nil {
		fmt.Fprintf(os.Stderr, "error: %v\n", err)
		os.Exit(1)
	}
	logger := slog.New(slog.NewJSONHandler(os.Stderr, nil))
	egressURL, err := url.Parse(*egress)
	if err != nil || egressURL.Scheme != "https" || egressURL.Host == "" {
		logger.Error("forward: -egress must be an https URL", slog.String("egress", *egress))
		os.Exit(1)
	}
	certs, err := certcache.New(*caCert, *caKey, 1000, 72*time.Hour)
	if err != nil {
		logger.Error("forward: load CA", slog.String("error", err.Error()))
		os.Exit(1)
	}
	v4, err := net.Listen("tcp4", net.JoinHostPort("0.0.0.0", strconv.Itoa(*port)))
	if err != nil {
		logger.Error("forward: listen", slog.String("error", err.Error()))
		os.Exit(1)
	}
	f := forward.New(forward.Config{Egress: egressURL, Certs: certs, Bundle: *bundle, DecryptList: *decryptList, Events: *events, OriginalTarget: forward.OriginalDst, Logger: logger})
	// A machine without IPv6 has no IPv6 traffic to redirect.
	if v6, err := net.Listen("tcp6", net.JoinHostPort("::", strconv.Itoa(*port))); err == nil {
		go func() {
			logger.Error("forward stopped on IPv6", slog.String("error", f.Serve(v6).Error()))
			os.Exit(1)
		}()
	} else {
		logger.Info("forward: no IPv6 listener", slog.String("error", err.Error()))
	}
	logger.Info("forward starting", slog.Int("port", *port), slog.String("egress", egressURL.Host))
	if err := f.Serve(v4); err != nil {
		logger.Error("forward stopped", slog.String("error", err.Error()))
		os.Exit(1)
	}
}
