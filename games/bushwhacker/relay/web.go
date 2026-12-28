package main

// The game's build, served on the public port.

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"io/fs"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
)

// webTypes are the types of the files in a build. The image has no system table
// of them, and the standard library's own lacks some.
var webTypes = map[string]string{
	".css":   "text/css; charset=utf-8",
	".glb":   "model/gltf-binary",
	".html":  "text/html; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".txt":   "text/plain; charset=utf-8",
	".wasm":  "application/wasm",
	".woff2": "font/woff2",
}

// webTimeout replaces the server's write timeout, which would cut off a model
// on a slow connection.
const webTimeout = 2 * time.Minute

type webFile struct {
	contentType string
	etag        string
	body        []byte
	// Nil where compressing does not pay.
	gzipped []byte
}

// loadWeb reads the build in dir into memory, a few megabytes, and compresses
// it once. Only those files are served, by their exact names: there are no
// directory listings, and no path leads elsewhere.
func loadWeb(dir string) (http.HandlerFunc, error) {
	files := map[string]webFile{}
	root := os.DirFS(dir)
	err := fs.WalkDir(root, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		body, err := fs.ReadFile(root, name)
		if err != nil {
			return err
		}
		if name == "index.html" {
			// Tells the game that this server is its relay (client/net.ts).
			body = bytes.Replace(body, []byte("<head>"), []byte(`<head><meta name="relay" content="same-origin">`), 1)
		}
		sum := sha256.Sum256(body)
		file := webFile{
			contentType: webTypes[path.Ext(name)],
			etag:        base64.RawURLEncoding.EncodeToString(sum[:12]),
			body:        body,
		}
		if file.contentType == "" {
			file.contentType = "application/octet-stream"
		}
		var compressed bytes.Buffer
		zip, err := gzip.NewWriterLevel(&compressed, gzip.BestCompression)
		if err != nil {
			return err
		}
		if _, err := zip.Write(body); err != nil {
			return err
		}
		if err := zip.Close(); err != nil {
			return err
		}
		if compressed.Len() < len(body)*9/10 {
			file.gzipped = compressed.Bytes()
		}
		files["/"+name] = file
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("WEB_DIR: %w", err)
	}
	index, ok := files["/index.html"]
	if !ok {
		return nil, fmt.Errorf("WEB_DIR: no index.html in %q", dir)
	}
	files["/"] = index

	return func(w http.ResponseWriter, r *http.Request) {
		file, ok := files[r.URL.Path]
		if !ok {
			http.NotFound(w, r)
			return
		}
		h := w.Header()
		h.Set("Content-Type", file.contentType)
		h.Set("X-Content-Type-Options", "nosniff")
		// Not every name carries a hash of the content, so ask each time.
		h.Set("Cache-Control", "no-cache")
		body, etag := file.body, file.etag
		if file.gzipped != nil {
			h.Set("Vary", "Accept-Encoding")
			if strings.Contains(r.Header.Get("Accept-Encoding"), "gzip") {
				h.Set("Content-Encoding", "gzip")
				body, etag = file.gzipped, etag+"-gzip"
			}
		}
		h.Set("ETag", `"`+etag+`"`)
		// A server without deadlines, as a test recorder, is left as it is.
		_ = http.NewResponseController(w).SetWriteDeadline(time.Now().Add(webTimeout))
		// Answers If-None-Match and ranges.
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(body))
	}, nil
}
