package kind

import (
	"strings"
	"testing"
)

func TestIsImage(t *testing.T) {
	tests := []struct {
		path string
		want bool
	}{
		{"logo.png", true},
		{"img/logo.PNG", true},
		{"a.ico", true},
		{"photo.bmp", true},
		{".png", true},
		{"a.svg", false},
		{"README", false},
		{"x.", false},
		{"a.png/README", false},
	}
	for _, tt := range tests {
		if got := IsImage(tt.path); got != tt.want {
			t.Errorf("IsImage(%q) = %v, want %v", tt.path, got, tt.want)
		}
	}
}

func TestIsImageExtension(t *testing.T) {
	tests := []struct {
		ext  string
		want bool
	}{
		{".png", true},
		{".JPG", true},
		{".svg", false},
		{".min.png", false},
		{"png", false},
		{".", false},
	}
	for _, tt := range tests {
		if got := IsImageExtension(tt.ext); got != tt.want {
			t.Errorf("IsImageExtension(%q) = %v, want %v", tt.ext, got, tt.want)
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
