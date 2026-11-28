package Review::Helper::Kind;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;

my %KIND_BY_EXT = (
    (map { ($_ => 'perl') } qw/pm pl t psgi pod/),
    (map { ($_ => 'javascript') } qw/js mjs cjs jsx/),
    (map { ($_ => 'typescript') } qw/ts mts cts tsx/),
    (map { ($_ => 'html') } qw/html htm/),
    (map { ($_ => 'xml') } qw/xml xsd xsl xslt/),
    (map { ($_ => 'markdown') } qw/md markdown/),
    (map { ($_ => 'shell') } qw/sh bash zsh ksh bashrc zshrc bash_profile/),
    (map { ($_ => 'yaml') } qw/yml yaml/),
    (map { ($_ => 'ini') } qw/ini cfg/),
    (map { ($_ => 'python') } qw/py pyi/),
    (map { ($_ => 'ruby') } qw/rb rake gemspec/),
    (map { ($_ => 'c') } qw/c h/),
    (map { ($_ => 'cpp') } qw/cpp cc cxx hpp hh hxx/),
    (map { ($_ => 'diff') } qw/diff patch/),
    (map { ($_ => 'image') } qw/png jpg jpeg gif webp bmp ico/),
    (map { ($_ => $_) } qw/css sql json toml go java/),
    rs => 'rust',
    mk => 'makefile',
);

my %KIND_BY_NAME = (
    (map { ($_ => 'makefile') } qw/makefile gnumakefile/),
    dockerfile => 'dockerfile',
);

my %KIND_BY_INTERPRETER = (
    perl => 'perl',
    (map { ($_ => 'shell') } qw/sh bash zsh ksh dash ash/),
    (map { ($_ => 'javascript') } qw/node nodejs/),
    python => 'python',
    ruby   => 'ruby',
);

sub kind_for($class, $path, $first_line = undef) {
    croak "kind_for() needs a path" unless defined $path;

    my ($name) = $path =~ m{([^/]*)\z};
    my ($ext)  = $name =~ m{\.([^.]+)\z};
    my $kind   = defined($ext) ? $KIND_BY_EXT{lc $ext} : undef;
    $kind //= $KIND_BY_NAME{lc $name};
    return $kind if $kind;

    return $class->_kind_by_interpreter($first_line) // 'text';
}

# The kind a #! line names: its interpreter, or the command env runs, less
# any version number (python3, perl5.36).
sub _kind_by_interpreter($class, $first_line) {
    return undef unless defined($first_line) && $first_line =~ m/^#!\s*(\S+)(.*)/;
    my ($program, $rest) = ($1, $2);
    ($program) = grep { !m/^-/ && !m/=/ } split ' ', $rest if $program =~ m{(?:^|/)env\z};
    return undef unless defined $program;
    $program =~ s{.*/}{};
    $program =~ s/[\d.]+\z//;
    return $KIND_BY_INTERPRETER{$program};
}

sub lines($class, $text) {
    return [] unless length $text;

    my @lines = CORE::split(/\n/, $text, -1);
    pop @lines if $text =~ m/\n\z/;
    return \@lines;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Kind - Pick a file's kind.

=head1 DESCRIPTION

Picks each file's kind, for highlighting and images, and splits text into
lines.

=head1 SYNOPSIS

    use Review::Helper::Kind;

    my $kind     = Review::Helper::Kind->kind_for('lib/Foo.pm', $first_line);
    my $lines    = Review::Helper::Kind->lines($text);

=head1 PUBLIC METHODS

=over 4

=item $kind = Review::Helper::Kind->kind_for($path)

=item $kind = Review::Helper::Kind->kind_for($path, $first_line)

Returns the file's kind: C<perl>, C<javascript>, C<typescript>, C<css>,
C<html>, C<xml>, C<markdown>, C<shell>, C<sql>, C<json>, C<yaml>, C<ini>,
C<toml>, C<python>, C<ruby>, C<go>, C<rust>, C<c>, C<cpp>, C<java>,
C<makefile>, C<dockerfile>, C<diff>, C<image>, or C<text>, by file extension,
or by file name for C<Makefile> and C<Dockerfile>. SVG is C<text>: it is
diffed and takes line feedback like any text file. A file with no known
extension or name takes its kind from a C<#!> line in C<$first_line>: Perl,
a shell (C<sh>, C<bash>, C<zsh>, C<ksh>, C<dash>, C<ash>), Node, Python or
Ruby, run directly or through C<env>. Whether a file is binary is decided by
the caller.

=item $lines = Review::Helper::Kind->lines($text)

Returns the lines of C<$text> without their newlines. A final newline does
not start another line.

=back

=head1 SOURCE

The source code repository for Review-Helper can be found at
L<https://github.com/exodist/Review-Helper>.

=head1 MAINTAINERS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 AUTHORS

=over 4

=item Chad Granum E<lt>exodist7@gmail.comE<gt>

=back

=head1 COPYRIGHT

Copyright Chad Granum E<lt>exodist7@gmail.comE<gt>.

This program is free software; you can redistribute it and/or
modify it under the same terms as Perl itself.

See L<https://dev.perl.org/licenses/>

=cut
