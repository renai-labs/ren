package ren

import (
	"fmt"
	"strings"
)

// ForwardConfig is the `ren.forward` block (fork change 15).
type ForwardConfig struct {
	// Listen is the address of the entry, for example 0.0.0.0:443.
	Listen string `yaml:"listen"`
	// Cert and Key: a public certificate for the egress host, which E2B checks.
	Cert string `yaml:"cert"`
	Key  string `yaml:"key"`
	// ACMEHost replaces Cert and Key with a Let's Encrypt certificate (TLS-ALPN-01, so Listen is :443).
	ACMEHost  string `yaml:"acme_host"`
	ACMECache string `yaml:"acme_cache"`
}

// Validate refuses an entry without a certificate.
func (c ForwardConfig) Validate() error {
	if c.Listen == "" {
		return nil
	}
	type field struct{ name, value string }
	fields := []field{{"cert", c.Cert}, {"key", c.Key}}
	if c.ACMEHost != "" {
		fields = []field{{"acme_cache", c.ACMECache}}
	}
	missing := []string{}
	for _, field := range fields {
		if field.value == "" {
			missing = append(missing, "forward."+field.name)
		}
	}
	if len(missing) > 0 {
		return fmt.Errorf("ren: %s required", strings.Join(missing, ", "))
	}
	return nil
}
