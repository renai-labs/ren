package ren

import (
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// minGzipBytes is the smallest masked body that goes back compressed: a
// smaller one gains less than gzip adds.
const minGzipBytes = 1024

// minMaskLength keeps short values, which also occur in ordinary text, out of
// the masks.
const minMaskLength = 8

type mask struct {
	value string
	shown string
}

// masksOf lists each injected value with the text shown in its place: the
// placeholder of a replace op, or "ren:MASKED" for a header Ren set. A
// header value such as "Bearer <token>" is masked whole and by its token.
func masksOf(ops []Op) []mask {
	var out []mask
	add := func(value, shown string) {
		if len(value) < minMaskLength {
			return
		}
		for _, form := range []string{value, url.QueryEscape(value), url.PathEscape(value), jsonEscaped(value)} {
			out = append(out, mask{value: form, shown: shown})
		}
	}
	for _, op := range ops {
		switch op.Op {
		case "replace":
			add(op.Value, op.Placeholder)
		case "setHeader":
			add(op.Value, "ren:MASKED")
			if _, token, ok := strings.Cut(op.Value, " "); ok {
				add(token, "ren:MASKED")
			}
		case "awsSign":
			add(op.SecretAccessKey, "ren:MASKED")
			add(op.SessionToken, "ren:MASKED")
		}
	}
	return out
}

func (a *Applied) replace(text string) string {
	for _, m := range a.masks {
		text = strings.ReplaceAll(text, m.value, m.shown)
	}
	return text
}

// Mask hides each injected value that comes back in the response headers
// and in a body of at most maxBodyBytes. A stream (server-sent events) or a
// larger or encoded body passes unchanged (README §6.3 rule 11). An answer
// with no body, such as one to HEAD, keeps its Content-Length.
func (a *Applied) Mask(resp *http.Response) {
	if a == nil || len(a.masks) == 0 {
		return
	}
	for name, values := range resp.Header {
		for i, value := range values {
			resp.Header[name][i] = a.replace(value)
		}
	}
	encoded := resp.Header.Get("Content-Encoding") != "" && !strings.EqualFold(resp.Header.Get("Content-Encoding"), "identity")
	bodyless := resp.Body == nil || resp.Body == http.NoBody || (resp.Request != nil && resp.Request.Method == http.MethodHead)
	if bodyless || encoded || strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") || resp.ContentLength > maxBodyBytes {
		return
	}
	prefix, err := io.ReadAll(io.LimitReader(resp.Body, maxBodyBytes+1))
	if err != nil || len(prefix) > maxBodyBytes {
		resp.Body = struct {
			io.Reader
			io.Closer
		}{io.MultiReader(bytes.NewReader(prefix), resp.Body), resp.Body}
		return
	}
	masked := []byte(a.replace(string(prefix)))
	if a.gzip && len(masked) >= minGzipBytes && resp.StatusCode != http.StatusPartialContent && isText(resp.Header.Get("Content-Type")) {
		masked = gzipped(masked)
		resp.Header.Set("Content-Encoding", "gzip")
		resp.Header.Add("Vary", "Accept-Encoding")
	}
	resp.Body = io.NopCloser(bytes.NewReader(masked))
	resp.ContentLength = int64(len(masked))
	resp.Header.Set("Content-Length", strconv.Itoa(len(masked)))
}

// acceptsGzip tells if the workload asked for gzip. The egress asks the
// upstream for plain text to mask it, then compresses the masked body for a
// workload that asked, so a large answer crosses the tunnel small.
func acceptsGzip(values []string) bool {
	for _, value := range values {
		for _, part := range strings.Split(value, ",") {
			coding, params, _ := strings.Cut(strings.TrimSpace(part), ";")
			if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
				continue
			}
			for param := range strings.SplitSeq(params, ";") {
				key, value, _ := strings.Cut(param, "=")
				if strings.EqualFold(strings.TrimSpace(key), "q") {
					quality, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
					return err == nil && quality > 0 && quality <= 1
				}
			}
			return true
		}
	}
	return false
}

func isText(contentType string) bool {
	kind := strings.ToLower(strings.TrimSpace(strings.SplitN(contentType, ";", 2)[0]))
	return strings.HasPrefix(kind, "text/") || strings.HasSuffix(kind, "/json") || strings.HasSuffix(kind, "+json") ||
		strings.HasSuffix(kind, "/xml") || strings.HasSuffix(kind, "+xml") || strings.HasSuffix(kind, "/javascript")
}

func gzipped(body []byte) []byte {
	var out bytes.Buffer
	writer := gzip.NewWriter(&out)
	_, _ = writer.Write(body)
	_ = writer.Close()
	return out.Bytes()
}
