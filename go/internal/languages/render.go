package languages

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

// renderStatus is whether a plugin's render command can run here, and why
// not when it cannot.
type renderStatus struct {
	available bool
	why       string
}

// The values of a plugin's render in GET /api/languages.
const (
	Available   = "available"
	Unavailable = "unavailable"
)

// CheckRenders checks, once, whether each loaded plugin's render command
// can run (standards/PLUGINS.md, 6.3).
func (l *Languages) CheckRenders() {
	for _, p := range l.Loaded() {
		p.RenderStatus()
	}
}

// RenderStatus is Available or Unavailable (the reason added to its
// problems), checked once; nil for a plugin with no render command.
func (p *Plugin) RenderStatus() *string {
	if p.render == nil {
		return nil
	}
	if p.rendered == nil {
		why := p.renderUnavailable()
		p.rendered = &renderStatus{available: why == "", why: why}
		if why != "" {
			p.addProblem("render unavailable: %s", why)
		}
	}
	status := Unavailable
	if p.rendered.available {
		status = Available
	}
	return &status
}

// renderUnavailable is why the render command cannot run, "" when it can:
// every program it requires on PATH, and the command, run with check in
// the plugin's directory with its input closed, exiting 0 within its
// timeout.
func (p *Plugin) renderUnavailable() string {
	for _, program := range p.render.requires {
		if _, err := exec.LookPath(program); err != nil {
			return fmt.Sprintf("'%s' is not on PATH", program)
		}
	}
	dir, err := p.DiskDir()
	if err != nil {
		return fmt.Sprintf("its files cannot be written to disk: %v", err)
	}
	program := p.render.command[0]
	file, err := exec.LookPath(program)
	if rel, ok := strings.CutPrefix(program, "./"); ok {
		file = filepath.Join(dir, filepath.FromSlash(rel))
		if st, statErr := os.Stat(file); statErr != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0o111 == 0 {
			return fmt.Sprintf("'%s' is not an executable file in the plugin", program)
		}
	} else if err != nil {
		return fmt.Sprintf("'%s' is not on PATH", program)
	}

	timeout := time.Duration(p.render.timeout) * time.Second
	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()
	cmd := exec.CommandContext(ctx, file, append(p.render.command[1:], "check")...)
	cmd.Args[0] = program
	cmd.Dir = dir
	cmd.Env = append(withoutRenderEnv(os.Environ()), "REVIEW_HELPER_PLUGIN="+dir, "REVIEW_HELPER_RENDER_PROTOCOL=1")
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	cmd.WaitDelay = time.Second
	err = cmd.Run()
	if ctx.Err() != nil {
		return fmt.Sprintf("its check did not finish within %d seconds", p.render.timeout)
	}
	var exit *exec.ExitError
	switch {
	case err == nil:
		return ""
	case errors.As(err, &exit):
		status := fmt.Sprintf("exited with status %d", exit.ExitCode())
		if ws, ok := exit.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			status = fmt.Sprintf("was killed by signal %d", ws.Signal())
		}
		if said := firstLine(stderr.String()); said != "" {
			status += ": " + said
		}
		return "its check " + status
	default:
		return fmt.Sprintf("its check could not run: %v", err)
	}
}

// withoutRenderEnv is env less the variables the render protocol sets.
func withoutRenderEnv(env []string) []string {
	out := make([]string, 0, len(env))
	for _, e := range env {
		if k, _, _ := strings.Cut(e, "="); k != "REVIEW_HELPER_PLUGIN" && k != "REVIEW_HELPER_RENDER_PROTOCOL" {
			out = append(out, e)
		}
	}
	return out
}

// firstLine is the first line of text with more than white space, trimmed.
func firstLine(text string) string {
	for line := range strings.SplitSeq(text, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}
