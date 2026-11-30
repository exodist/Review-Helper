package Review::Helper::Kind;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;

# Images are a core kind (standards/PLUGINS.md, 4.1): no plugin claims them.
my %IMAGE = map { ($_ => 1) } qw/png jpg jpeg gif webp bmp ico/;

sub is_image($class, $path) {
    croak "is_image() needs a path" unless defined $path;
    my ($ext) = $path =~ m{\.([^./]+)\z};
    return defined($ext) && $IMAGE{lc $ext} ? 1 : 0;
}

sub is_image_extension($class, $extension) {
    return $extension =~ m/\A\.([^.]+)\z/ && $IMAGE{lc $1} ? 1 : 0;
}

sub is_binary($class, $bytes) {
    return index(substr($bytes, 0, 8000), "\0") >= 0 ? 1 : 0;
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

Review::Helper::Kind - What every file kind shares: images, binary content, lines.

=head1 DESCRIPTION

The part of picking a file's kind that is core, whatever plugins are loaded
(F<standards/PLUGINS.md> section 4.1): whether a file is an image, and
whether its content is binary. The language kinds come from the plugins,
through L<Review::Helper::Languages>. Also splits text into lines.

=head1 SYNOPSIS

    use Review::Helper::Kind;

    my $image  = Review::Helper::Kind->is_image('img/logo.png');
    my $binary = Review::Helper::Kind->is_binary($bytes);
    my $lines  = Review::Helper::Kind->lines($text);

=head1 PUBLIC METHODS

=over 4

=item $bool = Review::Helper::Kind->is_image($path)

True when the file is an image, by its extension: C<png>, C<jpg>, C<jpeg>,
C<gif>, C<webp>, C<bmp> or C<ico>, in any case. SVG is not: it is diffed and
takes line feedback like any text file.

=item $bool = Review::Helper::Kind->is_image_extension($extension)

True when C<$extension> (C<.png>) is one of those; a plugin claiming it is a
load error.

=item $bool = Review::Helper::Kind->is_binary($bytes)

True when a NUL byte is in the first 8000 bytes.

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
