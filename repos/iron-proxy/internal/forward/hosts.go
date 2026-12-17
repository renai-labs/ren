package forward

import (
	"encoding/json"
	"errors"
	"io/fs"
	"log/slog"
	"net"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
)

// DecryptList is the list Ren writes for a sandbox.
type DecryptList struct {
	Hosts           []string `json:"hosts"`
	Ports           []int    `json:"ports"`
	IncludesAnyHost bool     `json:"includesAnyHost"`
}

// listFile reads the list again when the file changes; a missing file is an empty list.
type listFile struct {
	path   string
	logger *slog.Logger

	mu      sync.Mutex
	list    DecryptList
	modTime time.Time
	size    int64
}

func (l *listFile) current() DecryptList {
	info, err := os.Stat(l.path)
	l.mu.Lock()
	defer l.mu.Unlock()
	if errors.Is(err, fs.ErrNotExist) {
		l.list, l.modTime, l.size = DecryptList{}, time.Time{}, 0
		return l.list
	}
	if err != nil || (info.ModTime().Equal(l.modTime) && info.Size() == l.size) {
		return l.list
	}
	data, err := os.ReadFile(l.path)
	var list DecryptList
	if err == nil {
		err = json.Unmarshal(data, &list)
	}
	if err != nil {
		// A file being written is read again at the next connection.
		l.logger.Warn("forward: read the decrypt list", slog.String("error", err.Error()))
		return l.list
	}
	l.list, l.modTime, l.size = list, info.ModTime(), info.Size()
	return l.list
}

// neverDecrypt applies only with includesAnyHost; a host a credential names is still decrypted.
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

// matches reads `*.<domain>` as Ren reads a credential's hosts.
func matches(pattern, host string) bool {
	pattern = strings.ToLower(pattern)
	if rest, ok := strings.CutPrefix(pattern, "*"); ok && strings.HasPrefix(rest, ".") {
		return strings.HasSuffix(host, rest)
	}
	return pattern == host
}

// everyone marks a refusal for every TLS stack and source: a target that asks for a client certificate.
const everyone = "*"

// A container has its own trust store, so its refusal is kept apart from the machine's.
const (
	fromMachine   = "machine"
	fromContainer = "container"
)

// sourceOf: a program on the machine connects from one of the machine's own addresses.
func sourceOf(conn net.Conn) string {
	addr, ok := conn.RemoteAddr().(*net.TCPAddr)
	if !ok || addr.IP.IsLoopback() {
		return fromMachine
	}
	own, err := net.InterfaceAddrs()
	if err != nil {
		return fromMachine
	}
	for _, found := range own {
		if network, ok := found.(*net.IPNet); ok && network.IP.Equal(addr.IP) {
			return fromMachine
		}
	}
	return fromContainer
}

// refusalLasts lets a misread refusal heal; a program that really refuses fails once an hour.
const refusalLasts = time.Hour

// doubtWithin: a stopped program closes one handshake; a refusing one closes every one.
const doubtWithin = time.Minute

// refusals holds the hosts copied instead of decrypted, per host, TLS stack and source.
type refusals struct {
	logger *slog.Logger
	events string
	now    func() time.Time

	mu       sync.Mutex
	until    map[string]time.Time
	doubtful map[string]time.Time
}

func refusalKey(host, fingerprint, source string) string {
	return host + "|" + fingerprint + "|" + source
}

func (r *refusals) has(host, fingerprint, source string) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	for _, key := range []string{refusalKey(host, fingerprint, source), refusalKey(host, everyone, everyone)} {
		until, ok := r.until[key]
		if ok && now.Before(until) {
			return true
		}
		delete(r.until, key)
	}
	return false
}

// add counts a doubtful refusal only when a second follows within doubtWithin.
func (r *refusals) add(host, fingerprint, source, reason string, isDoubtful bool) {
	key := refusalKey(host, fingerprint, source)
	r.mu.Lock()
	defer r.mu.Unlock()
	now := r.now()
	if isDoubtful {
		first, seen := r.doubtful[key]
		if !seen || now.Sub(first) > doubtWithin {
			r.doubtful[key] = now
			return
		}
	}
	delete(r.doubtful, key)
	if until, ok := r.until[key]; ok && now.Before(until) {
		return
	}
	r.until[key] = now.Add(refusalLasts)
	r.logger.Info("forward: copying a host unread for an hour", slog.String("host", host), slog.String("fingerprint", fingerprint), slog.String("source", source), slog.String("reason", reason))
	r.write(map[string]string{"host": host, "fingerprint": fingerprint, "source": source, "reason": reason})
}

// write appends one event; a failed write only logs.
func (r *refusals) write(event map[string]string) {
	if r.events == "" {
		return
	}
	line, _ := json.Marshal(event) // a map of strings always encodes
	file, err := os.OpenFile(r.events, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err == nil {
		_, err = file.Write(append(line, '\n'))
		err = errors.Join(err, file.Close())
	}
	if err != nil {
		r.logger.Warn("forward: write an event", slog.String("error", err.Error()))
	}
}

// decrypts never decrypts the egress's own host, which would loop without the login.
func (f *Forwarder) decrypts(host, fingerprint, source string, list DecryptList) bool {
	host = strings.ToLower(host)
	if f.refusals.has(host, fingerprint, source) || host == strings.ToLower(f.cfg.Egress.Hostname()) {
		return false
	}
	match := func(pattern string) bool { return matches(pattern, host) }
	if slices.ContainsFunc(list.Hosts, match) {
		return true
	}
	return list.IncludesAnyHost && !slices.ContainsFunc(neverDecrypt, match)
}
