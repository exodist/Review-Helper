package Review::Helper::Languages::Plugin;
use v5.36;

our $VERSION = '0.003';

use Carp qw/croak/;
use File::Spec();
use Scalar::Util qw/looks_like_number/;

use Review::Helper::Kind();
use Review::Helper::Util qw/json_decode/;

use Object::HashBase qw{
    <name
    <set
    <dir
    <manifest
    <files
    <claims
    <errors
    <problems
    <kept
    <conflicts
    <also_in
    +replaces
};

# The plugin format versions this backend loads (standards/PLUGINS.md, 8).
my %FORMATS = (1 => 1);

# The claim types of files.json, in the order they are listed.
my @CLAIM_TYPES = qw/extensions names interpreters/;

# The core kinds no plugin may be named.
my %CORE = map { ($_ => 1) } qw/image text/;

# The manifest fields that name a file in the plugin.
my @NAMED = qw/page drafter breakdowns/;

sub init($self) {
    croak "'$_' is a required attribute" for grep { !defined $self->{$_} } NAME(), SET(), DIR();

    $self->{+CLAIMS}    //= [];
    $self->{+ERRORS}    //= [];
    $self->{+PROBLEMS}  //= [];
    $self->{+KEPT}      //= [];
    $self->{+CONFLICTS} //= [];
    $self->{+ALSO_IN}   //= [];
}

# Read the plugin in $dir, named by the directory's name. Every load error
# found is in errors(); a plugin with none can load.
sub read($class, %args) {
    my $self  = $class->new(%args);
    my $hljs  = $args{hljs} // {};
    my $name  = $self->{+NAME};
    my $error = sub ($msg) { push @{$self->{+ERRORS}} => $msg };

    if    ($CORE{$name})                    { $error->("'$name' is a core kind") }
    elsif ($name !~ m/\A[a-z][a-z0-9-]*\z/) { $error->("'$name' is not a plugin name") }

    my $manifest = $self->{+MANIFEST} = $self->_json('language.json');
    my $files    = $self->{+FILES}    = $self->_json('files.json');
    $self->_check_manifest($manifest, $hljs) if $manifest;
    $self->_check_files($files)              if $files;

    return $self;
}

sub loadable($self) { @{$self->{+ERRORS}} ? 0 : 1 }

sub title($self) {
    my $title = $self->{+MANIFEST} ? $self->{+MANIFEST}{title} : undef;
    return defined($title) && !ref($title) && length($title) ? $title : undef;
}

sub depends($self) { $self->{+MANIFEST}{depends} // [] }

sub render($self) { $self->{+MANIFEST} ? $self->{+MANIFEST}{render} : undef }

# Whether the backend renders a documentation format of its files: a docs
# entry rendered_by backend (standards/PLUGINS.md, 5.6).
sub renders_docs($self) {
    my $docs = $self->{+MANIFEST} ? $self->{+MANIFEST}{docs} : undef;
    return 0 unless ref($docs) eq 'ARRAY';
    return (grep { ref($_) eq 'HASH' && ($_->{rendered_by} // '') eq 'backend' } @$docs) ? 1 : 0;
}

# The seconds one run of the render command may take.
sub render_timeout($self) {
    my $timeout = ($self->render // {})->{timeout} // 10;
    return $timeout > 60 ? 60 : $timeout + 0;
}

sub add_error($self, $msg) { push @{$self->{+ERRORS}} => $msg }

sub add_problem($self, $msg) { push @{$self->{+PROBLEMS}} => $msg }

sub add_conflict($self, $claim, $other) { push @{$self->{+CONFLICTS}} => [$claim, $other] }

sub add_also_in($self, $dir) { push @{$self->{+ALSO_IN}} => $dir }

sub set_kept($self, $kept) { $self->{+KEPT} = $kept }

sub replaces($self) { $self->{+REPLACES} }

sub set_replaces($self, $plugin) { $self->{+REPLACES} = $plugin }

# The kept claims in the shape of files.json, with only the types it has.
sub kept_files($self) {
    my %files;
    push @{$files{$_->{type}}} => $_->{value} for @{$self->{+KEPT}};
    return \%files;
}

# The file a manifest field names, for GET /languages/NAME/FILE: the page
# module, or the highlighter's grammar file.
sub serves($self, $file) {
    my $manifest = $self->{+MANIFEST} // return undef;
    my $grammar  = ref($manifest->{highlighter}) eq 'HASH' ? $manifest->{highlighter}{grammar} : undef;
    return 'text/javascript; charset=utf-8' if defined($manifest->{page}) && $manifest->{page} eq $file;
    return undef unless defined($grammar) && $grammar eq $file;
    return $grammar =~ m/\.json\z/ ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8';
}

# How a claim is written for people: an interpreter as #!name.
sub claim_text($class, $claim) {
    return $claim->{type} eq 'interpreters' ? "#!$claim->{value}" : $claim->{value};
}

sub _json($self, $file) {
    my $path = File::Spec->catfile($self->{+DIR}, $file);
    unless (-f $path) {
        $self->add_error("$file is missing");
        return undef;
    }
    my $data;
    my $ok = open(my $fh, '<:raw', $path);
    $ok &&= eval { $data = json_decode(join '' => <$fh>); 1 };
    return $data if $ok && ref($data) eq 'HASH';
    $self->add_error("$file does not parse as a JSON object");
    return undef;
}

sub _check_manifest($self, $manifest, $hljs) {
    my $name   = $self->{+NAME};
    my $format = $manifest->{format};
    if (!defined $format) {
        $self->add_error("language.json has no format");
    }
    elsif (ref($format) || !looks_like_number($format) || !grep { $format == $_ } keys %FORMATS) {
        $self->add_error("language.json's format is not one this backend loads (" . join(', ' => sort keys %FORMATS) . ")");
    }
    $self->add_error("language.json's name is not the directory's name, '$name'") unless defined($manifest->{name}) && !ref($manifest->{name}) && $manifest->{name} eq $name;
    $self->add_error("language.json has no title")                                unless defined $self->title;

    # A field that is null is absent.
    $self->_check_highlighter($manifest->{highlighter}, $hljs) if defined $manifest->{highlighter};
    for my $field (@NAMED) {
        $self->_check_named($field, $manifest->{$field}) if defined $manifest->{$field};
    }
    $self->_check_render($manifest->{render}) if defined $manifest->{render};

    my $depends = $manifest->{depends};
    $self->add_error("depends must be a list of plugin names") if defined($depends) && !$self->_strings($depends);
    return;
}

sub _check_highlighter($self, $highlighter, $hljs) {
    my @given = ref($highlighter) eq 'HASH' ? grep { defined $highlighter->{$_} } qw/hljs grammar/ : ();
    return $self->add_error("highlighter must name one of hljs and grammar") unless @given == 1;

    my $value = $highlighter->{$given[0]};
    if ($given[0] eq 'hljs') {
        return $self->add_error("highlighter's hljs must be a language name")                                 unless defined($value) && !ref($value) && length($value);
        $self->add_problem("highlighter hljs '$value' is not a language the page ships; its files are plain") unless $hljs->{$value};
        return;
    }
    return $self->add_error("highlighter's grammar must name a .js or .json file") unless defined($value) && !ref($value) && $value =~ m/\.(?:js|json)\z/;
    return $self->_check_named('highlighter.grammar', $value);
}

# A file the manifest names: a relative path, with no '..' segment, to a
# file in the plugin.
sub _check_named($self, $field, $value) {
    return $self->add_error("$field must name a file in the plugin")                 unless defined($value) && !ref($value);
    return $self->add_error("$field: '$value' is not a relative path in the plugin") unless $self->_relative($value);
    return $self->add_error("$field: '$value' is missing")                           unless -f File::Spec->catfile($self->{+DIR}, split m{/} => $value);
    return;
}

sub _check_render($self, $render) {
    return $self->add_error("render must be an object") unless ref($render) eq 'HASH';

    my $command = $render->{command};
    if (!$self->_strings($command) || !@$command) {
        $self->add_error("render: command must be a list of strings");
    }
    elsif ($command->[0] =~ m{\A\./(.*)\z}s) {
        $self->_check_named('render', $1);
    }
    $self->add_error("render: requires must be a list of strings") if defined($render->{requires}) && !$self->_strings($render->{requires});

    my $timeout = $render->{timeout} // return;
    return $self->add_error("render: timeout must be a whole number of seconds from 1 to 60") unless !ref($timeout) && $timeout =~ m/\A[0-9]+\z/ && $timeout >= 1;
    $self->add_problem("render: timeout $timeout is above 60; 60 is used") if $timeout > 60;
    return;
}

sub _check_files($self, $files) {
    my %seen;
    for my $type (@CLAIM_TYPES) {
        next unless defined $files->{$type};
        my $list = $files->{$type};
        unless ($self->_strings($list) && !grep { !length } @$list) {
            $self->add_error("files.json's $type must be a list of non-empty strings");
            next;
        }
        for my $value (@$list) {
            if ($type eq 'extensions' && $value !~ m/\A\../s) {
                $self->add_error("files.json: extension '$value' does not start with '.'");
                next;
            }
            if ($type eq 'extensions' && Review::Helper::Kind->is_image_extension($value)) {
                $self->add_error("files.json claims $value, an image extension (images are core)");
                next;
            }
            my $key = $self->claim_key($type, $value);
            push @{$self->{+CLAIMS}} => {type => $type, value => $value, key => $key} unless $seen{$key}++;
        }
    }
    return;
}

# What two claims share when they are the same claim: a name or an
# extension compared without regard to ASCII case, an interpreter exactly.
sub claim_key($class, $type, $value) {
    return "$type\0" . ($type eq 'interpreters' ? $value : $value =~ tr/A-Z/a-z/r);
}

sub _strings($self, $list) {
    return ref($list) eq 'ARRAY' && !grep { !defined || ref } @$list;
}

sub _relative($self, $path) {
    return length($path) && !grep { $_ eq '' || $_ eq '.' || $_ eq '..' } split m{/} => $path, -1;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::Languages::Plugin - One language plugin, as read from its directory.

=head1 DESCRIPTION

A language plugin (F<standards/PLUGINS.md>): a directory holding
F<language.json> (the manifest) and F<files.json> (the files it claims).
C<read> reads and checks both, recording each load error
(F<standards/PLUGINS.md> section 7.4) in C<errors> and each problem that is
not one (an unknown highlighter, a render timeout above 60) in
C<problems>. L<Review::Helper::Languages> combines plugins into the set a
command uses and records in each what it keeps.

=head1 SYNOPSIS

    use Review::Helper::Languages::Plugin;

    my $plugin = Review::Helper::Languages::Plugin->read(
        name => 'perl',
        set  => 'shipped',
        dir  => '/path/to/languages/perl',
        hljs => {perl => 1},
    );
    print "$_\n" for @{$plugin->errors};

=head1 ATTRIBUTES

=over 4

=item $name = $plugin->name()

The plugin's name: its directory's name.

=item $set = $plugin->set()

The set it came from: C<user> or C<shipped>.

=item $dir = $plugin->dir()

Its directory on disk.

=item $manifest = $plugin->manifest()

F<language.json>, decoded; undef when it is missing or does not parse.

=item $files = $plugin->files()

F<files.json>, decoded; undef when it is missing or does not parse.

=item $claims = $plugin->claims()

Each claim of F<files.json>, once, in the order listed (extensions, names,
interpreters): C<< {type => 'extensions', value => '.pm', key => ...} >>.
C<key> is the same for two claims that are the same claim.

=item $errors = $plugin->errors()

Its load errors, for people.

=item $problems = $plugin->problems()

Problems that are not load errors, for people.

=item $kept = $plugin->kept()

The claims it keeps once the sets are combined.

=item $conflicts = $plugin->conflicts()

Each claim it lost to another plugin of its set: C<[$claim, $other_name]>.

=item $dirs = $plugin->also_in()

For a name found twice in the user set, the other directories holding it.

=back

=head1 PUBLIC METHODS

=over 4

=item $plugin = Review::Helper::Languages::Plugin->read(name => $name, set => $set, dir => $dir, hljs => \%names)

Read the plugin in C<$dir>. C<hljs> holds the highlight.js language names
the page ships, as keys.

=item $bool = $plugin->loadable()

True when it has no load error.

=item $title = $plugin->title()

The manifest's C<title>, or undef.

=item $names = $plugin->depends()

The names of the plugins it depends on.

=item $render = $plugin->render()

The manifest's C<render>, or undef.

=item $bool = $plugin->renders_docs()

True when the manifest's C<docs> has an entry C<rendered_by> C<backend>:
the plugin's render command renders a documentation format of its files.

=item $seconds = $plugin->render_timeout()

The seconds one run of its render command may take: C<timeout>, 10 when
absent, 60 at most.

=item $plugin->add_error($msg)

=item $plugin->add_problem($msg)

=item $plugin->add_conflict($claim, $other_name)

=item $plugin->add_also_in($dir)

=item $plugin->set_kept(\@claims)

=item $plugin->set_replaces($other)

Record what combining the sets found.

=item $other = $plugin->replaces()

The plugin it replaces whole, or undef.

=item $files = $plugin->kept_files()

The kept claims in the shape of F<files.json>, with only the types it has.

=item $type = $plugin->serves($file)

The content type C<GET /languages/NAME/FILE> sends C<$file> with, when it is
the plugin's page module or highlighter grammar file; else undef.

=item $text = Review::Helper::Languages::Plugin->claim_text($claim)

A claim as written for people: an interpreter as C<#!name>.

=item $key = Review::Helper::Languages::Plugin->claim_key($type, $value)

What two claims share when they are the same claim: a name or an extension
compared without regard to ASCII case, an interpreter exactly.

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
