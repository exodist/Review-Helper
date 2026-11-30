// Package kind holds what every file kind shares, whatever language
// plugins are loaded (standards/PLUGINS.md, section 4.1): whether a file is
// an image, and whether its content is binary. The language kinds come
// from the plugins (package languages); check counts only the contents
// that are text.
package kind

import (
	"bytes"
	"path"
	"strings"
)

// The core kinds: no plugin may be named either.
const (
	Text  = "text"
	Image = "image"
)

// imageExts are the extensions of images, a core kind. SVG is not one: it
// is diffed and takes line feedback like any text file.
var imageExts = map[string]bool{"png": true, "jpg": true, "jpeg": true, "gif": true, "webp": true, "bmp": true, "ico": true}

// IsImage reports whether the file at p is an image, by its extension.
func IsImage(p string) bool {
	name := path.Base(p)
	dot := strings.LastIndexByte(name, '.')
	return dot >= 0 && dot < len(name)-1 && imageExts[strings.ToLower(name[dot+1:])]
}

// IsImageExtension reports whether ext (".png") is an image's extension;
// a plugin claiming one is a load error.
func IsImageExtension(ext string) bool {
	rest, ok := strings.CutPrefix(ext, ".")
	return ok && rest != "" && !strings.Contains(rest, ".") && imageExts[strings.ToLower(rest)]
}

// IsBinary reports whether a NUL byte is in the first 8000 bytes.
func IsBinary(data []byte) bool {
	return bytes.IndexByte(data[:min(len(data), 8000)], 0) >= 0
}

// IsText reports whether the content data of the file at p is text: not an
// image, and not binary.
func IsText(p string, data []byte) bool {
	return !IsImage(p) && !IsBinary(data)
}
