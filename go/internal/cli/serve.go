package cli

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/exec"
	"os/signal"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/exodist/Review-Helper/go/internal/languages"
	"github.com/exodist/Review-Helper/go/internal/server"
	"github.com/exodist/Review-Helper/go/internal/store"
)

// serveCmd serves a review's page and API until stopped.
type serveCmd struct {
	port, portCommand, listen, reviewer, repoRev text
	allowHosts                                   texts
	open, repoLanguages                          toggle
}

func (c *serveCmd) usage() string {
	return "review-helper serve REVIEW [--port N | --port-command CMD] [--listen ADDR] [--allow-host NAME]... [--open] [--reviewer NAME] [--repo-languages] [--repo-languages-rev R]"
}

func (c *serveCmd) options() []option {
	return []option{
		{name: "port", value: &c.port, usage: "Port to listen on. Default: any free port."},
		{name: "port-command", value: &c.portCommand, asGiven: true, usage: "A command that prints the port to listen on. Default: $REVIEW_HELPER_PORT_COMMAND."},
		{name: "open", value: &c.open, usage: "Open the page in a browser (Linux and macOS)."},
		{name: "listen", value: &c.listen, usage: "The address to listen on: an IPv4 or IPv6 address or a host name; 0.0.0.0 or :: listens on every interface. Default: $REVIEW_HELPER_LISTEN, else 127.0.0.1."},
		{name: "allow-host", value: &c.allowHosts, usage: "Also accept requests addressed to this host name, such as a DNS alias. Repeatable; $REVIEW_HELPER_ALLOW_HOSTS adds a comma-separated list."},
		{name: "reviewer", value: &c.reviewer, usage: "Who is reviewing, as recorded on comments and seen marks. Default: $REVIEW_HELPER_REVIEWER, else git's user.name and user.email, else the login name, else 'unknown'."},
		{name: "repo-languages", value: &c.repoLanguages, usage: "Load the runnable parts of the repository's plugins the human trusts (review-helper languages trust)."},
		{name: "repo-languages-rev", value: &c.repoRev, usage: "Read the repository's plugins from this revision. Default: where the review starts on its base."},
	}
}

func (c *serveCmd) run(ctx context.Context, out output, args []string) error {
	if len(args) != 1 {
		return &usageError{c.usage()}
	}
	port, err := c.pickPort(out.stderr)
	if err != nil {
		return err
	}
	listen := c.listen.value
	if !c.listen.set {
		listen = os.Getenv("REVIEW_HELPER_LISTEN")
	}
	if strings.TrimSpace(listen) == "" {
		listen = "127.0.0.1"
	}
	s, err := openReview(args[0])
	if err != nil {
		return err
	}
	set, err := repositorySet(s, c.repoRev, bool(c.repoLanguages))
	if err != nil {
		return err
	}
	langs, err := languages.LoadAll(set)
	if err != nil {
		return err
	}

	ln, err := listenOn(listen, port)
	if err != nil {
		return err
	}
	defer ln.Close()
	bound := ln.Addr().(*net.TCPAddr)
	local := bound.IP.IsLoopback()

	hosts := c.hosts()
	token, fqdn := "", ""
	if !local {
		if token, err = newToken(); err != nil {
			return err
		}
		fqdn = fullName()
		hosts = append(hosts, networkNames(listen, bound.IP, fqdn)...)
	}
	reviewer := c.reviewer.value
	if strings.TrimSpace(reviewer) == "" {
		reviewer = defaultReviewer(s.Repo())
	}
	// The server's log: what it could not do, and the review's files it
	// left out because they do not parse.
	s.Log = log.New(out.stderr, "review-helper serve: ", 0)
	srv := &http.Server{
		Handler: server.New(server.Config{
			Store:      s,
			Identity:   identity(s, reviewer),
			Token:      token,
			Port:       bound.Port,
			AllowHosts: hosts,
			Languages:  langs,
			Log:        out.stderr,
		}).Handler(),
		ReadHeaderTimeout: 30 * time.Second,
	}

	urls := serveURLs(listen, bound, fqdn)
	if token != "" {
		urls[0] += "?token=" + token // beyond loopback, the first URL is for other machines
	}
	for _, u := range urls {
		fmt.Fprintln(out.stdout, u)
	}
	if !local {
		fmt.Fprintf(out.stderr, "review-helper: listening on %s, beyond this machine: anyone with the token URL above can read this review and post comments, and anyone on this machine can without it; keep the URL private.\n", listen)
	}
	if names := langs.RunnableRepository(); !local && len(names) > 0 {
		fmt.Fprintf(out.stderr, "review-helper: WARNING: shared mode with runnable repository plugins (%s): their page modules run in the browser of every reviewer of this server, and their render commands on this machine.\n", strings.Join(names, ", "))
	}
	// Whether each render command can run is checked now, so serve
	// reports those that cannot with the plugins' other problems.
	langs.CheckRenders()
	for _, problem := range langs.Problems() {
		s.Log.Print(problem)
	}
	if c.open {
		openBrowser(urls[len(urls)-1], out.stderr)
	}
	return serveUntilStopped(ctx, srv, ln)
}

// serveUntilStopped serves until the server fails, ctx is done, or the
// process is told to stop; then it lets requests under way finish.
func serveUntilStopped(ctx context.Context, srv *http.Server, ln net.Listener) error {
	ctx, stop := signal.NotifyContext(ctx, os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() { done <- srv.Serve(ln) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	return srv.Shutdown(shutdown)
}

// identity says whose review this server serves.
func identity(s *store.Store, reviewer string) server.Identity {
	id := server.Identity{Repo: s.Repo().Root, Reviewer: reviewer}
	if login := loginName(); login != "" {
		id.User = &login
	}
	if host, err := os.Hostname(); err == nil {
		id.Host = &host
	}
	return id
}

// hosts are the host names given to allow: --allow-host, then
// $REVIEW_HELPER_ALLOW_HOSTS, each a comma-separated list.
func (c *serveCmd) hosts() []string {
	var hosts []string
	for _, list := range append(c.allowHosts, os.Getenv("REVIEW_HELPER_ALLOW_HOSTS")) {
		for name := range strings.SplitSeq(list, ",") {
			if name = strings.TrimSpace(name); name != "" {
				hosts = append(hosts, name)
			}
		}
	}
	return hosts
}

var digits = regexp.MustCompile(`^[0-9]+$`)

// pickPort is the port to listen on: --port, else the port command's
// (--port-command, else $REVIEW_HELPER_PORT_COMMAND), else 0, any free
// port.
func (c *serveCmd) pickPort(stderr io.Writer) (int, error) {
	if c.port.set && c.portCommand.set {
		return 0, errors.New("give --port or --port-command, not both")
	}
	if c.port.set {
		n, err := strconv.Atoi(c.port.value)
		if !digits.MatchString(c.port.value) || err != nil || n > 65535 {
			return 0, fmt.Errorf("invalid port '%s'", c.port.value)
		}
		return n, nil
	}
	command := c.portCommand.value
	if !c.portCommand.set {
		command = os.Getenv("REVIEW_HELPER_PORT_COMMAND")
	}
	if strings.TrimSpace(command) == "" {
		return 0, nil
	}
	return runPortCommand(command, stderr)
}

// runPortCommand runs the command, split on white space and never through
// a shell, and returns the port it prints.
func runPortCommand(command string, stderr io.Writer) (int, error) {
	argv := strings.Fields(command)
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Stderr = stderr
	out, err := cmd.Output()
	var exit *exec.ExitError
	switch {
	case errors.As(err, &exit):
		return 0, fmt.Errorf("port command '%s' failed with exit code %d", command, exit.ExitCode())
	case err != nil:
		return 0, fmt.Errorf("cannot run port command '%s': %w", command, err)
	}
	printed := strings.TrimSpace(string(out))
	n, err := strconv.Atoi(printed)
	if !digits.MatchString(printed) || err != nil || n < 1 || n > 65535 {
		return 0, fmt.Errorf("port command '%s' printed '%s', not a port number", command, printed)
	}
	return n, nil
}

// listenOn listens on addr, port. An IPv4 address listens on IPv4 alone:
// Go would take 0.0.0.0 to mean every IPv6 address too.
func listenOn(addr string, port int) (net.Listener, error) {
	network := "tcp"
	if ip, err := netip.ParseAddr(addr); err == nil && ip.Is4() {
		network = "tcp4"
	}
	ln, err := net.Listen(network, net.JoinHostPort(addr, strconv.Itoa(port)))
	if err != nil {
		return nil, fmt.Errorf("cannot listen on %s port %d: %w", addr, port, err)
	}
	return ln, nil
}

// newToken is a launch token: 32 random bytes, in hex.
func newToken() (string, error) {
	var b [32]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", fmt.Errorf("token: %w", err)
	}
	return hex.EncodeToString(b[:]), nil
}

// serveURLs are the URLs to print: the one to open from another machine,
// then the loopback one when the socket answers on loopback too. fqdn is
// this machine's name, for a wildcard address.
func serveURLs(listen string, bound *net.TCPAddr, fqdn string) []string {
	url := func(host string) string {
		return "http://" + net.JoinHostPort(host, strconv.Itoa(bound.Port)) + "/"
	}
	switch {
	case bound.IP.IsLoopback():
		return []string{url(bound.IP.String())}
	case !bound.IP.IsUnspecified():
		return []string{url(listen)}
	// Go binds a wildcard on both stacks, so the address given says which.
	case net.ParseIP(listen).To4() == nil:
		return []string{url(fqdn), url("::1")}
	default:
		return []string{url(fqdn), url("127.0.0.1")}
	}
}

// fullName is this machine's fully qualified name, else its host name.
func fullName() string {
	name, err := os.Hostname()
	if err != nil {
		return "localhost"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if cname, err := net.DefaultResolver.LookupCNAME(ctx, name); err == nil && cname != "" {
		return strings.TrimSuffix(cname, ".")
	}
	return name
}

// networkNames are the names a browser elsewhere may put in the Host
// header: the address given and the one bound (unless a wildcard), this
// machine's host name and fqdn and the addresses they resolve to, and the
// addresses outgoing traffic leaves from. Other interfaces' addresses need
// --allow-host.
func networkNames(listen string, bound net.IP, fqdn string) []string {
	var names []string
	if host, err := os.Hostname(); err == nil {
		names = append(names, host)
	}
	names = append(names, fqdn)
	hosts := append([]string{}, names...)
	for _, h := range []string{listen, bound.String()} {
		if ip := net.ParseIP(h); ip == nil || !ip.IsUnspecified() {
			hosts = append(hosts, h)
		}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	for _, n := range names {
		addrs, err := net.DefaultResolver.LookupHost(ctx, n)
		if err != nil {
			continue
		}
		for _, a := range addrs {
			a, _, _ = strings.Cut(a, "%")
			hosts = append(hosts, a)
		}
	}
	// Connecting a UDP socket picks a route without sending anything.
	for _, peer := range []string{"192.0.2.1:9", "[2001:db8::1]:9"} {
		if conn, err := net.Dial("udp", peer); err == nil {
			if a, ok := conn.LocalAddr().(*net.UDPAddr); ok {
				hosts = append(hosts, a.IP.String())
			}
			conn.Close()
		}
	}
	return hosts
}

// openBrowser opens the URL with the desktop's opener on Linux and macOS,
// and does nothing elsewhere. Some openers wait for the browser, which
// waits for the server, so nothing waits on the opener but a goroutine
// that reaps it.
func openBrowser(url string, stderr io.Writer) {
	var opener string
	switch runtime.GOOS {
	case "linux":
		opener = "xdg-open"
	case "darwin":
		opener = "open"
	default:
		return
	}
	cmd := exec.Command(opener, url)
	if err := cmd.Start(); err != nil {
		fmt.Fprintf(stderr, "Could not run '%s'; open the URL by hand.\n", opener)
		return
	}
	go func() { _ = cmd.Wait() }()
}
