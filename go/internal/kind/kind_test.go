package kind

import (
	"strings"
	"testing"
)

func TestKindOf(t *testing.T) {
	byPath := map[string]string{
		"lib/Foo.pm": "perl", "t/basic.t": "perl", "app.mjs": "javascript", "ui/App.tsx": "typescript",
		"bin/setup.sh": "shell", ".zshrc": "shell", "conf.YAML": "yaml", "setup.cfg": "ini",
		"src/main.rs": "rust", "rules.mk": "makefile", "sub/Makefile": "makefile", "GNUmakefile": "makefile",
		"docker/Dockerfile": "dockerfile", "logo.png": "image", "a.svg": "text", "README": "text",
		"main.go": "go", "x.": "text",
	}
	for p, want := range byPath {
		if got := Of(p, ""); got != want {
			t.Errorf("Of(%q) = %q, want %q", p, got, want)
		}
	}
	byLine := map[string]string{
		"#!/usr/bin/env perl": "perl", "#!/usr/bin/perl -w": "perl", "#!/usr/bin/perl5.36": "perl",
		"#!/bin/sh": "shell", "#! /bin/bash -e": "shell", "#!/usr/bin/env zsh": "shell", "#!/bin/dash": "shell",
		"#!/usr/bin/env node": "javascript", "#!/usr/bin/env python3": "python", "#!/usr/bin/python3.12": "python",
		"#!/usr/bin/env -S ruby -w": "ruby", "#!/usr/bin/env FOO=1 perl": "perl",
		"#!/usr/bin/awk -f": "text", "#!/usr/bin/env": "text", "# not a shebang: /bin/sh": "text",
	}
	for line, want := range byLine {
		if got := Of("bin/tool", line); got != want {
			t.Errorf("Of(bin/tool, %q) = %q, want %q", line, got, want)
		}
	}
}

func TestIsText(t *testing.T) {
	tests := []struct {
		name, path, data string
		want             bool
	}{
		{"text", "lib/Foo.pm", "package Foo;\n", true},
		{"empty", "empty.txt", "", true},
		{"an image by its extension", "logo.png", "not really a picture", false},
		{"a NUL early on", "data.bin", "ab\x00cd", false},
		{"a NUL past 8000 bytes", "big.txt", strings.Repeat("x", 8000) + "\x00", true},
		{"svg is text", "a.svg", "<svg/>", true},
	}
	for _, tt := range tests {
		if got := IsText(tt.path, []byte(tt.data)); got != tt.want {
			t.Errorf("%s: IsText(%q) = %v, want %v", tt.name, tt.path, got, tt.want)
		}
	}
}
