// Package testrepo makes scratch git repositories, with reviews in them,
// for tests.
package testrepo

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// New makes an empty repository on branch main, isolated from the user's
// and the system's git configuration, and returns its directory.
func New(t testing.TB) string {
	t.Helper()
	if _, err := exec.LookPath("git"); err != nil {
		t.Skip("git is not installed")
	}
	dir, err := filepath.EvalSymlinks(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	Git(t, dir, "init", "-q", "-b", "main")
	Git(t, dir, "config", "user.name", "Tester")
	Git(t, dir, "config", "user.email", "tester@example.com")
	return dir
}

// Git runs git in dir and returns its output, trimmed.
func Git(t testing.TB, dir string, args ...string) string {
	t.Helper()
	cmd := exec.Command("git", append([]string{"-C", dir}, args...)...)
	cmd.Env = append(os.Environ(), "GIT_CONFIG_NOSYSTEM=1", "GIT_CONFIG_GLOBAL="+os.DevNull,
		"GIT_AUTHOR_NAME=Tester", "GIT_AUTHOR_EMAIL=tester@example.com",
		"GIT_COMMITTER_NAME=Tester", "GIT_COMMITTER_EMAIL=tester@example.com")
	out, err := cmd.CombinedOutput()
	if err != nil {
		t.Fatalf("git %s: %v\n%s", strings.Join(args, " "), err, out)
	}
	return strings.TrimSpace(string(out))
}

// Write writes a file under dir, making its directories.
func Write(t testing.TB, dir, path, content string) {
	t.Helper()
	file := filepath.Join(dir, filepath.FromSlash(path))
	if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}

// Commit writes each path's content (a nil content deletes the file),
// commits, and returns the commit's id.
func Commit(t testing.TB, dir, message string, files map[string]*string) string {
	t.Helper()
	for path, content := range files {
		if content == nil {
			Git(t, dir, "rm", "-q", "--", path)
			continue
		}
		Write(t, dir, path, *content)
		Git(t, dir, "add", "--", path)
	}
	Git(t, dir, "commit", "-q", "--allow-empty", "-m", message)
	return Git(t, dir, "rev-parse", "HEAD")
}

// Text is a file content for Commit.
func Text(s string) *string { return &s }

// Review writes reviews/NAME/review.json in the repository at dir, and
// returns the review's directory.
func Review(t testing.TB, dir, name, reviewJSON string) string {
	t.Helper()
	Write(t, dir, "reviews/"+name+"/review.json", reviewJSON)
	return filepath.Join(dir, "reviews", name)
}
