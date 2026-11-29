package Review::Helper::CLI::Languages;
use v5.36;

our $VERSION = '0.003';

use Cwd qw/getcwd/;

use Review::Helper::Languages;
use Review::Helper::Languages::Repository;
use Review::Helper::Store;
use Review::Helper::VCS;

use Getopt::Yath;

option_group {group => 'languages', category => 'Languages Options'} => sub {
    option repo_languages     => (type => 'Bool',   description => 'Load the runnable parts of the repository\'s trusted plugins, as serve --repo-languages would.');
    option repo_languages_rev => (type => 'Scalar', description => 'Read the repository\'s plugins from this revision. Default: where REVIEW starts on its base.');
    option hash               => (type => 'Scalar', description => 'trust and choose: the repository plugin\'s content hash, as languages prints it.');
    option use                => (type => 'Scalar', description => 'choose: repository or installed, the plugin the human chose.');
};

my $USAGE = join ' | ' => (
    'review-helper languages [REVIEW] [--repo-languages-rev R] [--repo-languages]',
    'review-helper languages path NAME [REVIEW] [--repo-languages-rev R] [--repo-languages]',
    'review-helper languages trust NAME --hash H [REVIEW] [--repo-languages-rev R]',
    'review-helper languages choose NAME --use repository|installed --hash H [REVIEW] [--repo-languages-rev R]',
);

my %SUBCOMMANDS = map { ($_ => 1) } qw/path trust choose/;
my %RECORDS     = map { ($_ => 1) } qw/trust choose/;

sub usage($class) { $USAGE }

sub run($class, $settings, @args) {
    my $opts = $settings->languages;
    my $sub  = @args && $SUBCOMMANDS{$args[0]} ? $args[0] : '';
    if ($sub) { die "Usage: $USAGE\n" if @args < 2 || @args > 3 }
    else      { die "Usage: $USAGE\n" if @args > 1 }

    my ($hash, $use) = ($opts->hash, $opts->use);
    die "--hash and --use are for languages trust and languages choose\n"    if (defined($hash) || defined($use)) && !$RECORDS{$sub};
    die "--use is for languages choose\n"                                    if defined($use)                     && $sub ne 'choose';
    die "--repo-languages is not for languages trust and languages choose\n" if $opts->repo_languages             && $RECORDS{$sub};
    die "--hash is required\n"                                               if $RECORDS{$sub}                    && !(defined($hash) && $hash =~ m/\S/);
    die "--use must be repository or installed\n"                            if $sub eq 'choose'                  && !(defined($use)  && ($use eq 'repository' || $use eq 'installed'));

    my $review = $sub ? $args[2] : $args[0];
    my $rev    = $opts->repo_languages_rev;
    my ($store, $vcs);
    $vcs   = Review::Helper::VCS->detect(getcwd())      if defined($review) || defined($rev);
    $store = Review::Helper::Store->find($vcs, $review) if defined $review;
    my $repository = Review::Helper::Languages::Repository->for_command(store => $store, vcs => $vcs, rev => $rev, runnable => $opts->repo_languages);
    my $languages  = Review::Helper::Languages->new(repository => $repository);

    return print $languages->listing unless $sub;
    return $class->path($languages, $args[1]) if $sub eq 'path';

    die "No trusted revision to read the repository's plugins from: give a REVIEW that has a base, or --repo-languages-rev R\n" unless $repository;
    my $plugin = $class->repository_plugin($languages, $repository, $args[1], $hash);
    if ($sub eq 'trust') {
        $repository->trust->add_trust($repository->identity, $plugin->name, $plugin->hash);
        print "trusted " . $plugin->name . " " . $plugin->hash . "\n";
        return;
    }

    die "Repository plugin '" . $plugin->name . "' conflicts with no installed plugin: there is no choice to make\n" unless @{$plugin->against};
    $repository->trust->add_choice($repository->identity, $plugin->name, $plugin->hash, $languages->installed_refs($plugin->against), $use);
    print "chose $use for " . $plugin->name . " " . $plugin->hash . "\n";
    return;
}

# Print the directory of the loaded plugin; a repository plugin's only
# when its runnable parts load.
sub path($class, $languages, $name) {
    my $plugin = $languages->plugin($name) // die "No language plugin '$name' is loaded\n";
    die "The runnable parts of repository plugin '$name' do not load: that needs --repo-languages and the human's trust (languages trust)\n"
        if $plugin->set eq 'repository' && !$plugin->runs;
    print $plugin->dir, "\n";
    return;
}

# The repository set's plugin $name, whose content hash must be $hash.
sub repository_plugin($class, $languages, $repository, $name, $hash) {
    my $rev = $repository->rev;
    my ($plugin) = grep { $_->set eq 'repository' && $_->name eq $name } @{$languages->found};
    die "No repository plugin '$name' at $rev\n"                                                    unless $plugin;
    die "Repository plugin '$name' has no content hash: " . join('; ' => @{$plugin->errors}) . "\n" unless defined $plugin->hash;
    die "Repository plugin '$name' has content hash " . $plugin->hash . " at $rev, not $hash\n"     unless $plugin->hash eq $hash;
    return $plugin;
}

1;

__END__

=pod

=encoding UTF-8

=head1 NAME

Review::Helper::CLI::Languages - The C<review-helper languages> subcommand.

=head1 DESCRIPTION

    review-helper languages [REVIEW] [--repo-languages-rev R] [--repo-languages]
    review-helper languages path NAME [REVIEW] [--repo-languages-rev R] [--repo-languages]
    review-helper languages trust NAME --hash H [REVIEW] [--repo-languages-rev R]
    review-helper languages choose NAME --use repository|installed --hash H [REVIEW] [--repo-languages-rev R]

Without a subcommand, lists every language plugin found, loaded or not
(L<Review::Helper::Languages/listing>): for each, a line
C<< <name> <set> <title> >>, then lines starting with two spaces naming the
claims it keeps, the plugin it replaces, a repository plugin's content
hash, trust and whether it runs, its conflicts, the plugins of the other
side it conflicts with and the choice made, and its problems.

With C<REVIEW>, the repository set (L<Review::Helper::Languages::Repository>)
is read from where the review starts on its base, or from C<R> with
C<--repo-languages-rev>; with neither, it is not read. C<--repo-languages>
loads the runnable parts of trusted repository plugins, as
C<serve --repo-languages> does.

C<path NAME> prints the directory of the loaded plugin C<NAME>; a name no
loaded plugin has is an error, and so is a repository plugin whose
runnable parts do not load.

C<trust NAME> records in the trust record
(L<Review::Helper::Languages::Trust>) that the human trusts repository
plugin C<NAME>, whose content hash must be C<--hash>, and prints
C<trusted NAME HASH>. C<choose NAME> records the human's answer
(C<--use repository> or C<--use installed>) for repository plugin C<NAME>,
which must conflict with installed plugins, and prints
C<chose USE for NAME HASH>. Either is an error, writing nothing, without a
trusted revision, for a plugin not in the repository set, or for another
hash.

=head1 SYNOPSIS

    Review::Helper::CLI->run('languages');
    Review::Helper::CLI->run(languages => path => 'perl');
    Review::Helper::CLI->run(languages => trust => 'perl-extras', 'my-review', '--hash', $hash);

=head1 PUBLIC METHODS

=over 4

=item Review::Helper::CLI::Languages->run($settings, @args)

Run the subcommand C<@args> names: the listing, C<path>, C<trust> or
C<choose>. Dies on a usage error and on any error above.

=item Review::Helper::CLI::Languages->path($languages, $name)

Print the directory of the loaded plugin C<$name>.

=item $plugin = Review::Helper::CLI::Languages->repository_plugin($languages, $repository, $name, $hash)

The repository plugin C<$name>, which must have the content hash C<$hash>.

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
