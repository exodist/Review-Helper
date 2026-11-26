// Package podhtml renders POD as HTML through the system perl's
// Pod::Simple::XHTML, configured as the Perl backend configures it, so
// both send the same `docs` (standards/API.md, GET /api/file). Rendered
// documentation is optional: without perl, or without the module, there
// is no Renderer and the server sends no docs.
package podhtml

import (
	"bufio"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"os/exec"
	"strconv"
	"strings"
	"time"
)

// script reads POD documents from standard input, each as its length in
// bytes on a line of its own and then its UTF-8 bytes, and writes each
// one's HTML the same way. Reviewed POD is untrusted: no raw HTML targets,
// no links that leave the page (L<> renders as its text), and no ids that
// could clash with the page's.
const script = `
use strict;
use warnings;
use Encode qw(decode encode);
use Pod::Simple::XHTML;

binmode STDIN;
binmode STDOUT;
while (defined(my $size = <STDIN>)) {
    chomp $size;
    die "bad length '$size'\n" unless $size =~ m/\A[0-9]+\z/;
    my $got = read(STDIN, my $bytes, $size);
    die "input cut short\n" unless defined($got) && $got == $size;
    my $pod = decode('UTF-8', $bytes);

    # A unit's documentation is an excerpt; an item needs a list around it.
    $pod = "=over 4\n\n$pod\n\n=back" if $pod =~ m/\A=item\b/;

    my $parser = Pod::Simple::XHTML->new;
    $parser->unaccept_targets(qw/html HTML/);
    $parser->html_header('');
    $parser->html_footer('');
    $parser->no_errata_section(1);
    $parser->complain_stderr(0);
    $parser->output_string(\my $html);
    $parser->parse_string_document("=pod\n\n$pod\n\n=cut\n");
    $html //= '';

    $html =~ s/<a\b[^>]*>/<a>/g;
    $html =~ s/ id="[^"]*"//g;
    my $out = encode('UTF-8', $html);
    print length($out), "\n", $out;
}
`

// Renderer runs one perl that has Pod::Simple::XHTML.
type Renderer struct {
	perl string
}

// probeTimeout bounds the check that the module loads.
const probeTimeout = 10 * time.Second

// Find looks for perl on PATH and checks it loads Pod::Simple::XHTML. It
// returns an error saying why when it cannot render.
func Find(ctx context.Context) (*Renderer, error) {
	perl, err := exec.LookPath("perl")
	if err != nil {
		return nil, fmt.Errorf("no perl to render POD: %w", err)
	}
	ctx, cancel := context.WithTimeout(ctx, probeTimeout)
	defer cancel()
	var stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, perl, "-MPod::Simple::XHTML", "-e1")
	cmd.Stderr = &stderr
	if err := cmd.Run(); err != nil {
		return nil, fmt.Errorf("%s cannot load Pod::Simple::XHTML: %w: %s", perl, err, strings.TrimSpace(stderr.String()))
	}
	return &Renderer{perl: perl}, nil
}

// Render renders each POD document, in one run of perl, and returns the
// HTML of each in the same order. The caller bounds it through ctx.
func (r *Renderer) Render(ctx context.Context, pods []string) ([]string, error) {
	if len(pods) == 0 {
		return nil, nil
	}
	var in bytes.Buffer
	for _, pod := range pods {
		fmt.Fprintf(&in, "%d\n%s", len(pod), pod)
	}
	var out, stderr bytes.Buffer
	cmd := exec.CommandContext(ctx, r.perl, "-e", script)
	cmd.Stdin = &in
	cmd.Stdout = &out
	cmd.Stderr = &stderr
	cmd.WaitDelay = time.Second
	if err := cmd.Run(); err != nil {
		if ctxErr := ctx.Err(); ctxErr != nil {
			err = ctxErr
		}
		return nil, fmt.Errorf("render POD: %w: %s", err, strings.TrimSpace(stderr.String()))
	}

	html, err := readDocuments(&out)
	if err != nil {
		return nil, fmt.Errorf("render POD: %w", err)
	}
	if len(html) != len(pods) {
		return nil, fmt.Errorf("render POD: %d documents in, %d out", len(pods), len(html))
	}
	return html, nil
}

// readDocuments reads documents framed as the script writes them.
func readDocuments(r io.Reader) ([]string, error) {
	br := bufio.NewReader(r)
	var docs []string
	for {
		line, err := br.ReadString('\n')
		if errors.Is(err, io.EOF) && line == "" {
			return docs, nil
		}
		if err != nil {
			return nil, fmt.Errorf("read rendered POD: %w", err)
		}
		size, err := strconv.Atoi(strings.TrimSuffix(line, "\n"))
		if err != nil || size < 0 {
			return nil, fmt.Errorf("read rendered POD: bad length %q", line)
		}
		doc := make([]byte, size)
		if _, err := io.ReadFull(br, doc); err != nil {
			return nil, fmt.Errorf("read rendered POD: %w", err)
		}
		docs = append(docs, string(doc))
	}
}
