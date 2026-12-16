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

// DecryptList is the list that Ren writes for a sandbox: the hosts where a
// credential can go, the ports other than 80 and 443 that a credential names,
// and whether a credential goes to any host.
type DecryptList struct {
	Hosts           []string `json:"hosts"`
	Ports           []int    `json:"ports"`
	IncludesAnyHost bool     `json:"includesAnyHost"`
}

// listFile reads the decrypt list again when the file changes. A missing
// file is an empty list.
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

// everyone marks a refusal that holds for every TLS stack and source: the
// target asks for a client certificate, which only the program has.
const everyone = "*"

// Where a connection comes from: a program on this machine, or one in a
// container on it. A container has its own trust store, so its refusal says
// nothing about the machine's programs with the same TLS stack.
const (
	fromMachine   = "machine"
	fromContainer = "container"
)

// sourceOf says where a connection comes from. A program on the machine
// connects from one of the machine's own addresses; a container from its own
// address on a bridge network.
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

// refusalLasts is how long the forwarder copies a refused host for a TLS
// stack. After it, the forwarder decrypts again: a refusal it misread heals,
// and a program that really refuses costs one failed connection an hour.
const refusalLasts = time.Hour

// doubtWithin is how soon a second doubtful refusal must follow the first. A
// program stopped during its handshake closes it once; a program that refuses
// without an alert closes every handshake.
const doubtWithin = time.Minute

// refusals holds the hosts that this forwarder copies instead of decrypting,
// per host, TLS stack (a ClientHello fingerprint) and source. A refusal is
// written as one line to the events file, which the brain or the executor
// relays to Ren's telemetry.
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

// add records a refusal. A doubtful one (a close or a reset during the
// handshake) counts only when a second one follows within doubtWithin.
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

// write appends one event. A failed write only logs: the refusal holds all
// the same.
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

// decrypts says whether the forwarder decrypts a TLS connection of a TLS
// stack (a ClientHello fingerprint) from a source to host. It never decrypts
// its egress's host: a credential request to the forward entry would come
// back into it without the sandbox's login.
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
