package languages

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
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
	p.renderOnce.Do(func() {
		why := p.renderUnavailable()
		p.rendered = renderStatus{available: why == "", why: why}
		if why != "" {
			p.addProblem("render unavailable: %s", why)
		}
	})
	status := Unavailable
	if p.rendered.available {
		status = Available
	}
	return &status
}

// RendersDocs reports whether the backend renders documentation of the
// plugin's files: its manifest's docs has an entry rendered_by backend
// (standards/PLUGINS.md, 5.6) and its render command can run here.
func (p *Plugin) RendersDocs() bool {
	if !p.backendDocs {
		return false
	}
	status := p.RenderStatus()
	return status != nil && *status == Available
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
	res, err := p.runRender(context.Background(), "check", nil)
	var timeout *timeoutError
	var start *startError
	switch {
	case errors.As(err, &timeout):
		return "its check " + timeout.Error()
	case errors.As(err, &start):
		return "its check could not run: " + start.Error()
	case err != nil:
		return err.Error()
	case res.exit != nil:
		return "its check " + res.ended()
	}
	return ""
}

// DocBlock is one block's documentation, as the render command takes it.
type DocBlock struct {
	Name string
	Text string
}

// RecordStatus is what the render command made of one block.
type RecordStatus string

// The records of the render protocol's output.
const (
	RecordOK    RecordStatus = "ok"    // Text is the block's HTML
	RecordNone  RecordStatus = "none"  // not documentation it renders
	RecordError RecordStatus = "error" // Text says why it failed
)

// Record is the render command's answer for one block. Text is as the
// command wrote it, which may not be valid UTF-8.
type Record struct {
	Status RecordStatus
	Text   string
}

// Render runs the render command once over one file side's documentation
// (standards/PLUGINS.md, 6.1 and 6.2): path and revision name the side,
// blocks are in breakdown order. It returns one record per block. A run
// that times out, cannot run, exits non-zero or breaks the protocol
// returns an error saying so, and no records.
func (p *Plugin) Render(ctx context.Context, path, revision string, blocks []DocBlock) ([]Record, error) {
	if p.render == nil {
		return nil, fmt.Errorf("the %s plugin has no render command", p.Name)
	}
	var in bytes.Buffer
	writeFrame(&in, path)
	writeFrame(&in, revision)
	for _, b := range blocks {
		writeFrame(&in, b.Name)
		writeFrame(&in, b.Text)
	}
	who := "the " + p.Name + " plugin's render"
	res, err := p.runRender(ctx, "render", &in)
	switch {
	case err != nil:
		var timeout *timeoutError
		if errors.As(err, &timeout) {
			return nil, fmt.Errorf("%s %w", who, err)
		}
		return nil, fmt.Errorf("%s could not run: %w", who, err)
	case res.exit != nil:
		return nil, fmt.Errorf("%s %s", who, res.ended())
	}
	records, err := parseRecords(res.stdout.Bytes(), len(blocks))
	if err != nil {
		return nil, fmt.Errorf("%s broke the protocol: %w", who, err)
	}
	return records, nil
}

// writeFrame writes a frame: the byte length of text in ASCII digits, LF,
// then its bytes.
func writeFrame(b *bytes.Buffer, text string) {
	b.WriteString(strconv.Itoa(len(text)))
	b.WriteByte('\n')
	b.WriteString(text)
}

// parseRecords reads the records of count blocks from a run's output.
func parseRecords(out []byte, count int) ([]Record, error) {
	var records []Record
	for len(out) > 0 {
		status, rest, ok := bytes.Cut(out, []byte{'\n'})
		if !ok {
			return nil, errors.New("a record that does not end its line")
		}
		out = rest
		switch RecordStatus(status) {
		case RecordNone:
			records = append(records, Record{Status: RecordNone})
			continue
		case RecordOK, RecordError:
		default:
			return nil, fmt.Errorf("a record '%s' that is not ok, none or error", strings.ToValidUTF8(string(status[:min(len(status), 20)]), "\uFFFD"))
		}
		size, rest, ok := bytes.Cut(out, []byte{'\n'})
		n, err := strconv.Atoi(string(size))
		if !ok || err != nil || len(size) == 0 || strings.Trim(string(size), "0123456789") != "" {
			return nil, errors.New("a frame without a length")
		}
		if n > len(rest) {
			return nil, errors.New("a frame cut short")
		}
		records = append(records, Record{Status: RecordStatus(status), Text: string(rest[:n])})
		out = rest[n:]
	}
	if len(records) != count {
		return nil, fmt.Errorf("%d records for %d blocks", len(records), count)
	}
	return records, nil
}

// startError is a render command that could not be started.
type startError struct{ err error }

func (e *startError) Error() string { return e.err.Error() }
func (e *startError) Unwrap() error { return e.err }

// timeoutError is a run of the render command stopped at its timeout.
type timeoutError struct{ seconds int }

func (e *timeoutError) Error() string {
	return fmt.Sprintf("did not finish within %d seconds", e.seconds)
}

// runResult is how one run of the render command ended.
type runResult struct {
	stdout, stderr bytes.Buffer
	exit           *exec.ExitError // nil when it exited 0
}

// ended says how a run that did not exit 0 ended, with the first line it
// said on standard error.
func (r *runResult) ended() string {
	status := fmt.Sprintf("exited with status %d", r.exit.ExitCode())
	if ws, ok := r.exit.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
		status = fmt.Sprintf("was killed by signal %d", ws.Signal())
	}
	if said := firstLine(strings.ToValidUTF8(r.stderr.String(), "\uFFFD")); said != "" {
		status += ": " + said
	}
	return status
}

// runRender runs the render command once (standards/PLUGINS.md, 6.2): no
// shell, mode (render or check) its last argument, stdin its standard
// input (closed when nil), the plugin's directory as its working
// directory, and the protocol's environment. It runs in a process group of
// its own, killed whole at the plugin's timeout, which ends the run with a
// *timeoutError.
func (p *Plugin) runRender(ctx context.Context, mode string, stdin *bytes.Buffer) (*runResult, error) {
	dir, err := p.DiskDir()
	if err != nil {
		return nil, fmt.Errorf("its files cannot be written to disk: %w", err)
	}
	program := p.render.command[0]
	file, err := exec.LookPath(program)
	if rel, ok := strings.CutPrefix(program, "./"); ok {
		file = filepath.Join(dir, filepath.FromSlash(rel))
		if st, statErr := os.Stat(file); statErr != nil || !st.Mode().IsRegular() || st.Mode().Perm()&0o111 == 0 {
			return nil, fmt.Errorf("'%s' is not an executable file in the plugin", program)
		}
	} else if err != nil {
		return nil, fmt.Errorf("'%s' is not on PATH", program)
	}

	ctx, cancel := context.WithTimeout(ctx, time.Duration(p.render.timeout)*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, file, append(p.render.command[1:], mode)...)
	cmd.Args[0] = program
	cmd.Dir = dir
	cmd.Env = append(withoutRenderEnv(os.Environ()), "REVIEW_HELPER_PLUGIN="+dir, "REVIEW_HELPER_RENDER_PROTOCOL=1")
	if stdin != nil {
		cmd.Stdin = stdin
	}
	res := &runResult{}
	cmd.Stdout = &res.stdout
	cmd.Stderr = &res.stderr
	cmd.WaitDelay = time.Second
	ownProcessGroup(cmd)
	err = cmd.Run()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return nil, &timeoutError{p.render.timeout}
	}
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	if errors.As(err, &res.exit) {
		return res, nil
	}
	if err != nil {
		return nil, &startError{err}
	}
	return res, nil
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
