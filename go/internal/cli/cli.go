// Package cli is the command line (standards/CLI.md): it reads the
// arguments, runs one command, and reports how it went.
package cli

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"os/user"
	"slices"
	"strings"

	"github.com/exodist/Review-Helper/go/internal/git"
	"github.com/exodist/Review-Helper/go/internal/store"
)

// A command is one subcommand: its usage line, its options, and what it
// does with the arguments left once they are read.
type command interface {
	usage() string
	options() []option
	run(ctx context.Context, out output, args []string) error
}

// output is where a command writes: what it prints, and its warnings.
type output struct {
	stdout, stderr io.Writer
}

// commandNames are the subcommands, in the order help lists them.
var commandNames = []string{"check", "comment", "languages", "note", "open-comments", "serve", "skills", "unflag", "unused-breakdowns", "version"}

// newCommand is the subcommand called name, nil for none.
func newCommand(name string) command {
	switch name {
	case "check":
		return &checkCmd{}
	case "comment":
		return &commentCmd{}
	case "languages":
		return &languagesCmd{}
	case "note":
		return &noteCmd{}
	case "open-comments":
		return &openCommentsCmd{}
	case "serve":
		return &serveCmd{}
	case "skills":
		return &skillsCmd{}
	case "unflag":
		return &unflagCmd{}
	case "unused-breakdowns":
		return &unusedBreakdownsCmd{}
	case "version":
		return &versionCmd{}
	}
	return nil
}

// Run runs a command line and returns its exit status. A first argument
// that names no command is a review to serve. A command's output is held
// until it succeeds, so one that fails prints nothing on standard output;
// serve, which runs until stopped, prints as it goes.
func Run(ctx context.Context, args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		fmt.Fprint(stderr, usage())
		return 1
	}
	if a := args[0]; a == "help" || a == "--help" || a == "-h" {
		if len(args) > 1 {
			if cmd := newCommand(args[1]); cmd != nil {
				fmt.Fprint(stdout, help(cmd))
				return 0
			}
		}
		fmt.Fprint(stdout, usage())
		return 0
	}

	name, cmd := args[0], newCommand(args[0])
	if cmd == nil {
		name, cmd = "serve", newCommand("serve")
	} else {
		args = args[1:]
	}
	if slices.ContainsFunc(args, func(a string) bool { return a == "--help" || a == "-h" }) {
		fmt.Fprint(stdout, help(cmd))
		return 0
	}

	out := output{stdout: stdout, stderr: stderr}
	var held bytes.Buffer
	if name != "serve" {
		out.stdout = &held
	}
	rest, err := parseOptions(cmd.options(), args)
	if err == nil {
		err = cmd.run(ctx, out, rest)
	}
	if err != nil {
		fmt.Fprintf(stderr, "review-helper %s: %s\n", name, strings.TrimRight(err.Error(), "\n"))
		return 1
	}
	if _, err := stdout.Write(held.Bytes()); err != nil {
		return 1
	}
	return 0
}

func usage() string {
	return "Usage: review-helper <command> [options] [arguments]\n" +
		"       review-helper <review>\n" +
		"Commands: " + strings.Join(commandNames, ", ") + "\n"
}

// help is a command's usage line, then each of its options.
func help(cmd command) string {
	var b strings.Builder
	fmt.Fprintf(&b, "Usage: %s\n", cmd.usage())
	for _, o := range cmd.options() {
		fmt.Fprintf(&b, "  --%-14s %s\n", o.name, o.usage)
	}
	return b.String()
}

// usageError is a command given the wrong arguments.
type usageError struct{ usage string }

func (e *usageError) Error() string { return "usage: " + e.usage }

// openReview opens the review which names, in the repository holding the
// current directory.
func openReview(which string) (*store.Store, error) {
	repo, err := currentRepo()
	if err != nil {
		return nil, err
	}
	return store.Find(repo, which)
}

func currentRepo() (*git.Repo, error) {
	dir, err := os.Getwd()
	if err != nil {
		return nil, fmt.Errorf("current directory: %w", err)
	}
	return git.Find(dir)
}

// defaultReviewer is who is reviewing when no one is named:
// $REVIEW_HELPER_REVIEWER, else the repository user, else the login name,
// else "unknown".
func defaultReviewer(repo *git.Repo) string {
	if r := os.Getenv("REVIEW_HELPER_REVIEWER"); strings.TrimSpace(r) != "" {
		return r
	}
	if u := repo.User(); u != "" {
		return u
	}
	if l := loginName(); l != "" {
		return l
	}
	return "unknown"
}

// loginName is the user's login name, or "".
func loginName() string {
	if u, err := user.Current(); err == nil && u.Username != "" {
		return u.Username
	}
	for _, v := range []string{"LOGNAME", "USER"} {
		if s := os.Getenv(v); s != "" {
			return s
		}
	}
	return ""
}
