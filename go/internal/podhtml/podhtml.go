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
// no ids that could clash with the page's, and links only as the page
// takes them: a link to POD as data-pod and data-section, a web link's href
// only when it is http or https, anything else with no attributes. It
// configures Pod::Simple::XHTML through its link hooks, in a subclass, as
// the Perl backend does; it renders nothing itself.
const script = `
use strict;
use warnings;
use Encode qw(decode encode);
use Pod::Simple::XHTML;

# Pod::Simple::XHTML configured through its link hooks: a link to POD
# resolves to a marker, which links() turns into data-pod and data-section
# for the page to follow; a man page resolves to nothing.
package Review::Helper::Server::XHTML;
our @ISA = ('Pod::Simple::XHTML');

sub resolve_pod_page_link {
    my ($self, $to, $section) = @_;
    return undef unless defined($to) || defined($section);
    my $link = 'rh-pod:' . $self->encode_url(defined($to) ? "$to" : '');
    $link .= '#' . $self->encode_url("$section") if defined $section;
    return $link;
}

sub resolve_man_page_link { return undef }

# "=for highlighter language=X" names the language of the code examples
# after it, until the next one: they come out as
# <pre><code class="language-X">, the paragraph itself not at all.
sub start_for {
    my ($self, $flags) = @_;
    return $self->SUPER::start_for($flags) unless ($flags->{target} // '') eq 'highlighter';
    $self->{rh_highlighter} = '';
    return;
}

sub end_for {
    my ($self, @rest) = @_;
    my $text = delete $self->{rh_highlighter};
    return $self->SUPER::end_for(@rest) unless defined $text;
    ($self->{rh_language}) = $text =~ m/(?:\A|\s)language=([A-Za-z0-9_+#.-]+)/;
    return;
}

sub handle_text {
    my ($self, $text) = @_;
    return $self->{rh_highlighter} .= $text if defined $self->{rh_highlighter};
    return $self->SUPER::handle_text($text);
}

sub start_Verbatim {
    my ($self, @rest) = @_;
    $self->SUPER::start_Verbatim(@rest);
    $self->{scratch} =~ s/<code>\z/<code class="language-$self->{rh_language}">/ if defined $self->{rh_language};
    return;
}

# Each <a> as the page takes it: a link to POD as data-pod and
# data-section (the section's own text), a web link's href only when it
# is http or https, anything else with no attributes.
sub links {
    my ($self, $html) = @_;
    $html =~ s{<a\b([^>]*)>}{$self->_link($1)}ge;
    return $html;
}

sub _link {
    my ($self, $attrs) = @_;
    my ($href) = $attrs =~ m/\bhref="([^"]*)"/;
    my $url = defined($href) ? $self->decode_entities($href) : '';
    if (my ($to, $section) = $url =~ m/\Arh-pod:([^#]*)(?:#(.*))?\z/s) {
        my @data = grep { length $_->[1] } map { [$_->[0], _unescape($_->[1] // '')] } ([pod => $to], [section => $section]);
        return '<a' . join('' => map { " data-$_->[0]=\"" . $self->encode_entities($_->[1]) . '"' } @data) . '>';
    }
    return '<a href="' . $self->encode_entities($url) . '">' if $url =~ m{\Ahttps?://}i;
    return '<a>';
}

sub _unescape {
    my ($text) = @_;
    $text =~ s/%([0-9A-Fa-f]{2})/chr(hex($1))/ge;
    utf8::decode($text);
    return $text;
}

package main;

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

    my $parser = Review::Helper::Server::XHTML->new;
    $parser->unaccept_targets(qw/html HTML/);
    $parser->accept_targets('highlighter');
    $parser->html_header('');
    $parser->html_footer('');
    $parser->no_errata_section(1);
    $parser->complain_stderr(0);
    $parser->output_string(\my $html);
    $parser->parse_string_document("=pod\n\n$pod\n\n=cut\n");
    $html //= '';

    $html =~ s/ id="[^"]*"//g;
    $html = $parser->links($html);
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
