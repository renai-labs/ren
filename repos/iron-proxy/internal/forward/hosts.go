package forward

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

// List is the decrypt list that Ren writes for a sandbox: the hosts where a
// credential can go, the ports other than 80 and 443 that a credential names,
// and whether a credential goes to any host.
type List struct {
	Hosts   []string `json:"hosts"`
	Ports   []int    `json:"ports"`
	AnyHost bool     `json:"anyHost"`
}

// listFile reads the decrypt list again when the file changes. A missing
// file is an empty list.
type listFile struct {
	path   string
	logger *slog.Logger

	mu      sync.Mutex
	list    List
	modTime time.Time
	size    int64
}

func (l *listFile) current() List {
	info, err := os.Stat(l.path)
	l.mu.Lock()
	defer l.mu.Unlock()
	if errors.Is(err, fs.ErrNotExist) {
		l.list, l.modTime, l.size = List{}, time.Time{}, 0
		return l.list
	}
	if err != nil || (info.ModTime().Equal(l.modTime) && info.Size() == l.size) {
		return l.list
	}
	data, err := os.ReadFile(l.path)
	var list List
	if err == nil {
		err = json.Unmarshal(data, &list)
	}
	if err != nil {
		// A file that is being written reads again at the next connection.
		l.logger.Warn("forward: read the decrypt list", slog.String("error", err.Error()))
		return l.list
	}
	l.list, l.modTime, l.size = list, info.ModTime(), info.Size()
	return l.list
}

// neverDecrypt holds hosts that break when they are decrypted: package
// registries whose clients have their own trust stores, and apps that pin
// their certificates. It applies only when a credential goes to any host; a
// credential that names one of these hosts still decrypts it.
var neverDecrypt = []string{
	"registry.npmjs.org", "registry.yarnpkg.com",
	"pypi.org", "files.pythonhosted.org",
	"proxy.golang.org", "sum.golang.org",
	"index.crates.io", "static.crates.io",
	"repo.maven.apache.org", "repo1.maven.org",
	"rubygems.org", "index.rubygems.org",
	"deb.debian.org", "security.debian.org", "archive.ubuntu.com", "security.ubuntu.com", "*.alpinelinux.org",
	"*.docker.io", "*.docker.com",
	"github.com", "*.githubusercontent.com", "ghcr.io",
	"*.amazonaws.com",
	"*.google.com", "*.googleapis.com", "*.gstatic.com",
	"*.microsoft.com", "*.windowsupdate.com",
	"*.apple.com", "*.icloud.com", "*.mzstatic.com",
	"*.mozilla.org", "*.mozilla.net",
	"*.slack.com", "*.notion.so", "*.stripe.com", "*.okta.com", "*.duosecurity.com", "*.dropbox.com",
}

// matches says whether a host is a pattern's host: a name, or `*.<domain>`
// for the subdomains of one domain, as Ren matches a credential's hosts.
func matches(pattern, host string) bool {
	pattern = strings.ToLower(pattern)
	if rest, ok := strings.CutPrefix(pattern, "*"); ok && strings.HasPrefix(rest, ".") {
		return strings.HasSuffix(host, rest)
	}
	return pattern == host
}

// learned holds the hosts that this forwarder stopped decrypting, because a
// program refused its certificate or the target asked for a client
// certificate.
type learned struct {
	logger *slog.Logger
	mu     sync.Mutex
	hosts  map[string]struct{}
}

func (l *learned) has(host string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	_, ok := l.hosts[host]
	return ok
}

func (l *learned) add(host, reason string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if _, ok := l.hosts[host]; ok {
		return
	}
	l.hosts[host] = struct{}{}
	l.logger.Info("forward: learned a host to copy", slog.String("host", host), slog.String("reason", reason))
}

// decrypts says whether the forwarder decrypts a TLS connection to host. It
// never decrypts its egress's host: a credential request to the forward entry
// would come back into it without the sandbox's login.
func (f *Forwarder) decrypts(host string, list List) bool {
	host = strings.ToLower(host)
	if f.learned.has(host) || host == strings.ToLower(f.cfg.Egress.Hostname()) {
		return false
	}
	match := func(pattern string) bool { return matches(pattern, host) }
	if slices.ContainsFunc(list.Hosts, match) {
		return true
	}
	return list.AnyHost && !slices.ContainsFunc(neverDecrypt, match)
}
