package Review::Helper::Languages::Trust;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use Cpanel::JSON::XS();
use File::Spec();
use File::Temp();
use Path::Tiny qw/path/;

use Review::Helper::Util qw/now/;

use Object::HashBase qw{
    <file
    <data
};

my $JSON = Cpanel::JSON::XS->new->utf8->canonical->pretty;

# The answers a choice records.
my %USE = map { ($_ => 1) } qw/repository installed/;

sub init($self) {
    $self->{+DATA} //= {};
}

# The trust record's file: $XDG_CONFIG_HOME/review-helper/trusted.json,
# else under ~/.config; undef with neither. A relative XDG_CONFIG_HOME
# counts as unset.
sub default_file($class) {
    my $config = $ENV{XDG_CONFIG_HOME};
    unless (defined($config) && $config =~ m{\A/}) {
        my $home = $ENV{HOME};
        return undef unless defined($home) && length($home);
        $config = File::Spec->catdir($home, '.config');
    }
    return File::Spec->catfile($config, 'review-helper', 'trusted.json');
}

# Read the record in $file (default_file when not given); a missing file
# is an empty record, one that does not parse an error.
sub read($class, $file = $class->default_file) {
    my $self = $class->new(file => $file);
    return $self unless defined($file) && -e $file;

    open(my $fh, '<:raw', $file) or die "Cannot read the trust record $file: $!\n";
    my $bytes = do { local $/; <$fh> }
        // '';
    my $data;
    die "The trust record $file does not parse as a JSON object\n" unless eval { $data = $JSON->decode($bytes); 1 } && ref($data) eq 'HASH';
    for my $key (qw/trusted choices/) {
        die "The trust record $file: its $key is not a list\n" if defined($data->{$key}) && ref($data->{$key}) ne 'ARRAY';
    }
    $self->{+DATA} = $data;
    return $self;
}

# Whether an entry trusts the plugin of that repository (its root
# revisions) with that content hash.
sub trusts($self, $repository, $plugin, $hash) {
    return (grep { $self->_names($_, $repository, $plugin, $hash) } $self->_entries('trusted')) ? 1 : 0;
}

# The answer recorded for the repository plugin against exactly these
# installed plugins ([{plugin, set, hash}]), or undef.
sub choice($self, $repository, $plugin, $hash, $installed) {
    my $want = $self->_installed_key($installed);
    my $use;
    for my $entry (grep { $self->_names($_, $repository, $plugin, $hash) } $self->_entries('choices')) {
        next unless ref($entry->{installed}) eq 'ARRAY' && $self->_installed_key($entry->{installed}) eq $want;
        $use = $entry->{use};    # the last one written wins
    }
    return defined($use) && !ref($use) && $USE{$use} ? $use : undef;
}

# Record trust in the plugin, replacing an entry for the same repository,
# plugin and hash, and write the record.
sub add_trust($self, $repository, $plugin, $hash) {
    $self->_add(trusted => {repository => $repository, plugin => $plugin, hash => $hash, time => now()});
    return;
}

# Record the human's answer for the repository plugin against the
# installed plugins, replacing an entry for the same repository, plugin
# and hash, and write the record.
sub add_choice($self, $repository, $plugin, $hash, $installed, $use) {
    croak "'$use' is not repository or installed" unless $USE{$use};
    $self->_add(choices => {repository => $repository, plugin => $plugin, hash => $hash, installed => $installed, use => $use, time => now()});
    return;
}

sub _entries($self, $key) {
    return grep { ref($_) eq 'HASH' } @{$self->{+DATA}{$key} // []};
}

# Whether an entry names that repository, plugin and hash.
sub _names($self, $entry, $repository, $plugin, $hash) {
    my $repo = $entry->{repository};
    return 0 unless ref($repo) eq 'ARRAY' && @$repo == @$repository;
    return 0 if grep { !defined($repo->[$_]) || ref($repo->[$_]) || $repo->[$_] ne $repository->[$_] } 0 .. $#$repository;
    return 0 unless defined($entry->{plugin}) && !ref($entry->{plugin}) && $entry->{plugin} eq $plugin;
    return defined($entry->{hash}) && !ref($entry->{hash}) && $entry->{hash} eq $hash;
}

# The installed plugins of a choice, in an order that compares.
sub _installed_key($self, $installed) {
    my @keys;
    for my $ref (@$installed) {
        return "\0invalid" unless ref($ref) eq 'HASH';
        my @parts = map { $ref->{$_} } qw/plugin set hash/;
        return "\0invalid" if grep { !defined || ref } @parts;
        push @keys => join("\0" => @parts);
    }
    return join("\n" => sort @keys);
}

sub _add($self, $key, $entry) {
    my $file = $self->{+FILE} // die "No place for the trust record: neither XDG_CONFIG_HOME nor HOME is set\n";
    my %data = %{$self->{+DATA}};
    $data{format} //= 1;
    $data{$key} = [(grep { !(ref($_) eq 'HASH' && $self->_names($_, @{$entry}{qw/repository plugin hash/})) } @{$data{$key} // []}), $entry];

    # Written beside the file and renamed over it, so a reader never sees
    # half of it.
    my $path = path($file);
    $path->parent->mkpath;
    my $tmp = File::Temp->new(DIR => $path->parent->stringify, TEMPLATE => '.trusted-XXXXXX', UNLINK => 1);
    print $tmp $JSON->encode(\%data);
    close($tmp)                              or die "Cannot write $tmp: $!\n";
    chmod(0644, $tmp->filename)              or die "Cannot set the mode of $tmp: $!\n";
    rename($tmp->filename, $path->stringify) or die "Cannot rename $tmp to $file: $!\n";
    $self->{+DATA} = \%data;
    return;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages::Trust - The trust record: repository plugins trusted, and choices in conflicts.

=head1 DESCRIPTION

The trust record (F<standards/PLUGINS.md>, section 7.3.3), the file
F<$XDG_CONFIG_HOME/review-helper/trusted.json>: the repository plugins the
human trusts (C<trusted>) and their answers where a repository plugin
conflicts with installed ones (C<choices>, section 7.3.4). A repository is
named by its root revisions, a plugin by its name and content hash.

Rewriting the record keeps every field and entry it does not know, and
writes it to a file beside it renamed into place.

=head1 SYNOPSIS

    use Review::Helper::Languages::Trust;

    my $trust = Review::Helper::Languages::Trust->read;
    $trust->add_trust(\@roots, 'perl-extras', $hash) unless $trust->trusts(\@roots, 'perl-extras', $hash);

=head1 ATTRIBUTES

=over 4

=item $file = $trust->file()

The record's file; undef when there is no place for it.

=item $data = $trust->data()

The record as read, decoded.

=back

=head1 PUBLIC METHODS

=over 4

=item $file = Review::Helper::Languages::Trust->default_file()

F<$XDG_CONFIG_HOME/review-helper/trusted.json>, else
F<$HOME/.config/review-helper/trusted.json>; undef with neither. A
relative C<XDG_CONFIG_HOME> counts as unset.

=item $trust = Review::Helper::Languages::Trust->read()

=item $trust = Review::Helper::Languages::Trust->read($file)

Read the record. A missing file is an empty record; one that does not
parse as a JSON object, or whose C<trusted> or C<choices> is not a list,
is an error.

=item $bool = $trust->trusts(\@repository, $plugin, $hash)

True when a C<trusted> entry names that repository, plugin and hash.

=item $use = $trust->choice(\@repository, $plugin, $hash, \@installed)

C<repository> or C<installed>: the answer of the C<choices> entry naming
that repository, plugin and hash and exactly those installed plugins
(C<< [{plugin, set, hash}] >>, in any order); undef when none does.

=item $trust->add_trust(\@repository, $plugin, $hash)

Add a C<trusted> entry, with the time, replacing one for the same
repository, plugin and hash; write the record.

=item $trust->add_choice(\@repository, $plugin, $hash, \@installed, $use)

Add a C<choices> entry, with the time, replacing one for the same
repository, plugin and hash; write the record.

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
