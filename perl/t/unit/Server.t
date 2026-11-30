# Test origin: AI
use v5.36;
use Test2::V0;
use lib 't/lib';

use File::Temp qw/tempdir/;
use HTTP::Request::Common qw/GET POST/;
use Plack::Test;

use TestRepo qw/make_repo commit_file make_review write_file/;
use Review::Helper::Languages;
use Review::Helper::Server;
use Review::Helper::Store;
use Review::Helper::VCS;
use Review::Helper::Util qw/json_encode json_decode/;

my $HOST = 'http://127.0.0.1:5000';

# The user's own language plugins stay out.
$ENV{XDG_CONFIG_HOME} = tempdir(CLEANUP => 1);

my $FOO_V1 = join '' => map { "$_\n" } 'package Foo;', 'use v5.36;', '', 'sub new ($class) {', '    return bless {}, $class;', '}', '', q{sub name ($self) { 'foo' }}, '', '1;';
my $FOO_V2 = join '' => map { "$_\n" } 'package Foo;', 'use v5.36;', '', 'sub new ($class) {', '    return bless {}, $class;', '}', '', q{sub name ($self) { 'bar' }}, '',
    'sub greet ($self) {', q{    return 'hi ' . $self->name;}, '}', '', '1;', '', '__END__', '', '=item greet', '', 'Says I<hi>.', '', '=cut';
my $PNG = "\x89PNG\r\n\x1a\n\0\0\0\rIHDR";

my $dir = make_repo();
my $c0  = commit_file($dir, 'Start',   'README'     => "hello\n", 'data.bin'       => "x\0y", 'gone.txt'  => "bye\n");
my $c1  = commit_file($dir, 'Add Foo', 'lib/Foo.pm' => $FOO_V1,   'share/logo.png' => $PNG,   'notes.txt' => "caf\xe9\n");
my $c2  = commit_file($dir, 'Greet',   'lib/Foo.pm' => $FOO_V2,   'gone.txt'       => undef);
my $vcs = Review::Helper::VCS->detect($dir);

make_review($dir, 'r', title => 'Test review', base => $c0, head => $c2);
my $store = Review::Helper::Store->find($vcs, 'r');
my $blob1 = $vcs->file_id($c1, 'lib/Foo.pm');
my $blob2 = $vcs->file_id($c2, 'lib/Foo.pm');
my $note  = $store->add_note(color => 'yellow', kind => 'deviation', sentence => 'Check greet.', anchors => [{path => 'lib/Foo.pm', blob => $blob2, lines => [[10, 12]]}]);
write_file($dir, "reviews/breakdowns/$blob2.json", json_encode([{name => 'greet', lines => [[10, 12]], first_line => 'sub greet ($self) {', doc_lines => [[18, 22]]}, {name => 'name', lines => [[8, 8]], first_line => q{sub name ($self) { 'bar' }}}]));
write_file($dir, 'reviews/r/guide.json', json_encode([{target => {path => 'lib/Foo.pm'}, commentary => 'Start here.'}]));

my $ANN  = "Ann \x{c5}berg <ann\@example.com>";
my $app  = Review::Helper::Server->new(store => $store, reviewer => $ANN)->to_app;
my $test = Plack::Test->create($app);

sub request($req) { $test->request($req) }

sub get_json($path) {
    my $res = request(GET "$HOST$path");
    is($res->code, 200, "GET $path") or diag($res->content);
    return json_decode($res->content);
}

sub post_json($path, $data) {
    my $res = request(POST "$HOST$path", 'Content-Type' => 'application/json', Content => json_encode($data));
    return ($res->code, json_decode($res->content));
}

subtest access => sub {
    my $res = request(GET 'http://evil.example.com/api/review');
    is($res->code, 403, 'foreign host refused');
    like($res->content, qr/127\.0\.0\.1, localhost or an allowed host/, 'says why');

    is(request(GET 'http://localhost/api/review')->code,      200, 'localhost accepted');
    is(request(GET 'http://LOCALHOST:8080/api/review')->code, 200, 'localhost with a port accepted');
    is(request(GET "$HOST/api/review")->code,                 200, '127.0.0.1 with a port accepted');

    my $bad = GET "$HOST/api/review";
    $bad->header(Host => '127.0.0.1.evil.example.com');
    is(request($bad)->code, 403, 'a host that only starts like 127.0.0.1 is refused');

    $res = request(GET "$HOST/?token=anything");
    is($res->code,                 200,   'no token is needed, and a stale token URL still opens the page');
    is($res->header('Set-Cookie'), undef, 'no cookie is set');

    is(request(GET "$HOST/nowhere")->code,     404, 'unknown route');
    is(request(POST "$HOST/api/review")->code, 404, 'wrong method');

    my $host = sub ($test, $name) {
        my $req = GET "$HOST/api/review";
        $req->header(Host => $name);
        return $test->request($req)->code;
    };
    is($host->($test, '[::1]:5000'),        200, '[::1] accepted');
    is($host->($test, '[0:0:0:0:0:0:0:1]'), 200, 'in any spelling');
    is($host->($test, 'dev1'),              403, 'loopback-only mode refuses other names');
    is($host->($test, '[::1'),              403, 'a broken IPv6 host is refused');
    is($host->($test, '::1'),               403, 'an IPv6 host needs its brackets');
};

subtest allow_hosts => sub {
    my $server = Review::Helper::Server->new(store => $store, reviewer => $ANN, allow_hosts => ['dev1', 'Dev1.Example.COM', '10.1.2.3', '[2001:DB8:0::5]']);
    my $wide   = Plack::Test->create($server->to_app);
    my $code   = sub ($name) {
        my $req = GET "$HOST/api/review";
        $req->header(Host => $name);
        return $wide->request($req)->code;
    };
    is($code->('dev1:8080'),             200, 'a hostname');
    is($code->('dev1.example.com'),      200, 'an FQDN, in any case');
    is($code->('10.1.2.3:8080'),         200, 'an address');
    is($code->('[2001:db8::5]:8080'),    200, 'an IPv6 address, in any spelling');
    is($code->('127.0.0.1:8080'),        200, 'loopback still accepted');
    is($code->('localhost'),             200, 'localhost still accepted');
    is($code->('evil.example.com'),      403, 'other hosts refused');
    is($code->('dev1.evil.example.com'), 403, 'a host that only starts like an allowed one is refused');
    is($code->('10.1.2.4'),              403, 'other addresses refused');

    my $res = $wide->request(POST "$HOST/api/comment", Host => 'dev1:8080', 'Content-Type' => 'application/json', Origin => 'http://evil.example.com', Content => '{"body":"x"}');
    is($res->code, 403, 'an allowed host still needs a matching Origin');
    $res = $wide->request(POST "$HOST/api/seen", Host => 'dev1:8080', 'Content-Type' => 'application/json', Origin => 'http://127.0.0.1:8080', Content => qq({"note":"$note","seen":false}));
    is($res->code, 403, 'including an Origin naming another allowed host');
    $res = $wide->request(POST "$HOST/api/seen", Host => 'dev1:8080', 'Content-Type' => 'application/json', Origin => 'http://dev1:8080', Content => qq({"note":"$note","seen":false}));
    is($res->code, 200, 'a same-host Origin passes');
};

subtest token => sub {
    ok(Review::Helper::Server->is_loopback($_),     "$_ is loopback")     for qw/127.0.0.1 127.0.0.2 ::1 ::ffff:127.0.0.1/;
    ok(!Review::Helper::Server->is_loopback($_),    "$_ is not loopback") for qw/0.0.0.0 :: 10.0.0.1 ::2 fe80::1 ::ffff:10.0.0.1/;
    ok(!Review::Helper::Server->is_loopback(undef), 'no address is not loopback');

    my $token = 'ab' x 32;
    my $from  = sub ($server, $addr) {
        my $app = $server->to_app;
        return Plack::Test->create(sub ($env) {
            $app->({%$env, REMOTE_ADDR => $addr});
        });
    };
    my $server = Review::Helper::Server->new(store => $store, reviewer => $ANN, allow_hosts => ['dev1'], token => $token);
    my $remote = $from->($server, '192.0.2.7');
    my $get    = sub ($url, @headers) { $remote->request(GET $url, Host => 'dev1:5000', @headers) };

    my $res = $get->("$HOST/api/review");
    is($res->code, 401, 'another machine needs the token');
    like($res->content, qr/Open the URL review-helper printed/, 'and is told where to find it');
    is($get->("$HOST/?token=" . ('ab' x 31) . 'ac')->code, 401, 'a wrong token is refused');
    is($get->("$HOST/?token=ab")->code,                    401, 'so is a short one');

    $res = $get->("$HOST/?token=$token");
    is($res->code,                 303,                                                    'the token URL logs in');
    is($res->header('Location'),   '/',                                                    'and goes to the page without the token');
    is($res->header('Set-Cookie'), "rh_token_5000=$token; Path=/; HttpOnly; SameSite=Lax", 'setting a cookie for this port');
    $res = $get->("$HOST/api/review?x=2&token=$token&x=1");
    is($res->header('Location'), '/', 'from any path and query');
    for my $path ('//evil.example.com/', '/%2F%2Fevil.example.com/', '/%0d%0aX-Evil:%201', '/tok%65n') {
        $res = $get->("$HOST$path?tok%65n=$token");
        is([$res->code, scalar $res->header('Location'), scalar $res->header('X-Evil')], [303, '/', undef], "$path goes to the page, nothing of it in Location");
    }

    my $cookie = "rh_token_5000=$token";
    is($get->("$HOST/api/review", Cookie => $cookie)->code,                        200, 'the cookie lets that machine in');
    is($get->("$HOST/api/review", Cookie => "rh_token_5001=$token")->code,         401, "another port's cookie does not");
    is($get->("$HOST/api/review", Cookie => "rh_token_5000=" . ('cd' x 32))->code, 401, 'nor a wrong one');

    is($remote->request(GET "$HOST/api/review", Host => 'evil.example.com', Cookie => $cookie)->code, 403, 'the Host check still applies');
    $res = $remote->request(POST "$HOST/api/comment", Host => 'dev1:5000', Cookie => $cookie, 'Content-Type' => 'application/json', Origin => 'http://evil.example.com', Content => '{}');
    is($res->code, 403, 'and so does the Origin check');

    is($from->($server, $_)->request(GET "$HOST/api/review")->code,             200, "loopback ($_) needs no token") for qw/127.0.0.1 ::1 ::ffff:127.0.0.1/;
    is($from->($server, '127.0.0.1')->request(GET "$HOST/?token=$token")->code, 200, 'nor logs in with one');

    my $mock     = mock 'Review::Helper::Server' => (override => [api_review => sub { die "Broke at /secret/path line 1.\n" }]);
    my $warnings = warnings {
        $res = $get->("$HOST/api/review", Cookie => $cookie);
        is([$res->code, json_decode($res->content)], [500, {error => 'Internal error; the details are in the server output'}], 'beyond loopback, an internal error hides its details');
        $res = $from->($server, '127.0.0.1')->request(GET "$HOST/api/review");
        is([$res->code, json_decode($res->content)], [500, {error => "Internal error: Broke at /secret/path line 1.\n"}], 'loopback sees them');
    };
    is($warnings, ["Broke at /secret/path line 1.\n", "Broke at /secret/path line 1.\n"], 'both go to the server output');
    $mock = undef;

    my $open = Review::Helper::Server->new(store => $store, reviewer => $ANN);
    is($from->($open, '192.0.2.7')->request(GET "$HOST/api/review")->code, 200, 'without a token (loopback-only serving) nothing is asked');
};

subtest static => sub {
    my $res = request(GET "$HOST/");
    is($res->code, 200, 'index');
    like($res->header('Content-Type'), qr{^text/html},            'index is HTML');
    like($res->content,                qr{<script type="module"}, 'the page');

    $res = request(GET "$HOST/static/js/app.js");
    is([$res->code, $res->header('Content-Type')], [200, 'text/javascript; charset=utf-8'], 'JavaScript modules get text/javascript');

    $res = request(GET "$HOST/static/css/review.css");
    is([$res->code, $res->header('Content-Type')], [200, 'text/css; charset=utf-8'], 'CSS');

    is(request(GET "$HOST/static/js/missing.js")->code,   404, 'missing asset');
    is(request(GET "$HOST/static/html/index.html")->code, 200, 'the page shell is an asset too');

    # Each of these names ux/css/review.css, which exists, by a route through '..'.
    is(request(GET "$HOST/static/js/%2e%2e/css/review.css")->code, 404, 'encoded .. refused');
    is(request(GET "$HOST/static/js/..%2Fcss%2Freview.css")->code, 404, 'encoded slash .. refused');

    is(request(GET "$HOST/static/AGENTS.md")->code,        404, 'files beside the assets are not served');
    is(request(GET "$HOST/static/t/logic.test.mjs")->code, 404, 'nor the page\'s tests');
    is(request(GET "$HOST/static/js")->code,               404, 'a directory is not a file');
};

subtest blob => sub {
    my $res = request(GET "$HOST/api/content/$c2/lib/Foo.pm");
    is([$res->code, $res->header('Content-Type'), $res->content], [200, 'text/plain; charset=utf-8', $FOO_V2], 'text content');
    is($res->header('Content-Security-Policy'),                   'sandbox',                                   'sandboxed');
    is($res->header('X-Content-Type-Options'),                    'nosniff',                                   'no sniffing');

    is(request(GET "$HOST/api/content/$c1/lib/Foo.pm")->content, $FOO_V1, 'content at an earlier commit');

    $res = request(GET "$HOST/api/content/$c1/share/logo.png");
    is([$res->code, $res->header('Content-Type'), $res->content], [200, 'image/png', $PNG], 'image by extension, raw bytes');

    is(request(GET "$HOST/api/content/$c2/lib")->code,                   404, 'a directory is not a file');
    is(request(GET "$HOST/api/content/$c0/lib/Foo.pm")->code,            404, 'absent at that commit');
    is(request(GET "$HOST/api/content/" . ('0' x 40) . '/README')->code, 404, 'unknown commit');
    is(request(GET "$HOST/api/content/$c2/lib/%2e%2e/README")->code,     404, '.. refused');
};

subtest cross_origin => sub {
    my $res = request(POST "$HOST/api/comment", 'Content-Type' => 'text/plain', Content => '{}');
    is($res->code, 415, 'a text/plain POST is refused');
    $res = request(POST "$HOST/api/comment", Content => [x => 1]);
    is($res->code, 415, 'a form POST is refused');
    $res = request(POST "$HOST/api/comment");
    is($res->code, 415, 'a POST with no body type is refused');

    $res = request(POST "$HOST/api/comment", 'Content-Type' => 'application/json', Origin => 'http://127.0.0.1:3000', Content => '{}');
    is($res->code, 403, 'a POST from another origin is refused');
    like($res->content, qr/Cross-origin/, 'says why');

    is($store->discussion, [], 'none of them added a comment');

    ($res) = request(POST "$HOST/api/seen", 'Content-Type' => 'application/json; charset=utf-8', Origin => 'http://127.0.0.1:5000', Content => qq({"note":"$note","seen":false}));
    is($res->code, 200, 'same origin with a charset is accepted');
};

subtest review => sub {
    my $data = get_json('/api/review');
    is($data->{standard_version},   D(),                                                             'the standard version');
    is($data->{review},             {name => 'r', title => 'Test review', base => $c0, head => $c2}, 'the review');
    is($data->{identity}{reviewer}, $ANN,                                                            'who is reviewing');
    is($data->{target}{start},      $c0,                                                             'where the commits start');
    is($data->{target}{head},       $c2,                                                             'and end');
    is(
        $data->{target}{commits},
        [
            {revision => $c1, parent => $c0, parents => [$c0], subject => 'Add Foo', message => "Add Foo\n", author => 'Tester <tester@example.com>', authored => D()},
            {revision => $c2, parent => $c1, parents => [$c1], subject => 'Greet',   message => "Greet\n",   author => 'Tester <tester@example.com>', authored => D()},
        ],
        'the commits, oldest first',
    );
    is($data->{notes},      [{id => $note, time => D(), color => 'yellow', kind => 'deviation', sentence => 'Check greet.', anchors => [{path => 'lib/Foo.pm', blob => $blob2, lines => [[10, 12]]}]}], 'the notes');
    is($data->{guide},      [{target => {path => 'lib/Foo.pm'}, commentary => 'Start here.'}],                                                                                                          'the guide');
    is($data->{discussion}, [],                                                                                                                                                                         'no discussion yet');
    is($data->{seen},       {},                                                                                                                                                                         'nothing seen yet');
    is($data->{seen_files}, {},                                                                                                                                                                         'no file viewed yet');
};

subtest tree => sub {
    my %kinds = (README => 'text', 'data.bin' => 'text', 'lib/Foo.pm' => 'perl', 'notes.txt' => 'text', 'share/logo.png' => 'image');
    is(get_json("/api/tree?rev=$c2")->{files}, [map { +{path => $_, blob => $vcs->file_id($c2, $_), kind => $kinds{$_}} } sort keys %kinds], 'as it is: every file with its content id and kind, no status');

    my $delta = get_json("/api/tree?rev=$c2&base=$c0");
    is(
        $delta->{files},
        [
            {path => 'README',         blob   => D(), kind => 'text'},
            {path => 'data.bin',       blob   => D(), kind => 'text'},
            {path => 'gone.txt',       status => 'D'},
            {path => 'lib/Foo.pm',     blob   => D(), kind => 'perl',  status => 'A'},
            {path => 'notes.txt',      blob   => D(), kind => 'text',  status => 'A'},
            {path => 'share/logo.png', blob   => D(), kind => 'image', status => 'A'},
        ],
        'the delta: what changed since the base, deleted files too',
    );
    is([$delta->{rev}, $delta->{base}],                   [$c2, $c0], 'the revisions, resolved');
    is(get_json("/api/tree?rev=HEAD&base=HEAD~1")->{rev}, $c2,        'any revision name');

    my $scoped = get_json("/api/tree?rev=$c2&base=$c1&scope=review");
    is(
        $scoped->{files},
        [
            {path => 'gone.txt',       status => 'D'},
            {path => 'lib/Foo.pm',     blob   => D(), kind => 'perl', status => 'M'},
            {path => 'notes.txt',      blob   => D(), kind => 'text'},
            {path => 'share/logo.png', blob   => D(), kind => 'image'},
        ],
        'the review scope: files any commit changed, only those the commit shown changed with a status',
    );
    is($scoped->{scope}, 'review',           'the scope');
    is($scoped->{paths}, [sort keys %kinds], 'every path at the revision');

    is([map { $_->{path} } @{get_json("/api/tree?rev=$c2&scope=review&also=README&also=nowhere.txt")->{files}}], ['README',   'lib/Foo.pm', 'notes.txt', 'share/logo.png'], 'also adds a file, one not there is left out');
    is([map { $_->{path} } @{get_json("/api/tree?rev=$c1&scope=review")->{files}}],                              ['gone.txt', 'lib/Foo.pm', 'notes.txt', 'share/logo.png'], 'at an earlier commit, a file deleted later is there');
    ok(!exists(get_json("/api/tree?rev=$c2")->{paths}), 'no paths without a scope');
    is(request(GET "$HOST/api/tree?rev=$c2&scope=all")->code,   400, 'an unknown scope');
    is(request(GET "$HOST/api/tree?rev=$c2&also=README")->code, 400, 'also without a scope');

    is(request(GET "$HOST/api/tree")->code,           400, 'needs a revision');
    is(request(GET "$HOST/api/tree?rev=nope")->code,  404, 'an unknown revision');
    is(request(GET "$HOST/api/tree?rev=--all")->code, 400, 'not an option');
};

subtest languages => sub {
    my $user = tempdir(CLEANUP => 1);
    write_file($user, 'tool/files.json',    json_encode({names  => ['Toolfile'], interpreters => ['tool']}));
    write_file($user, 'tool/language.json', json_encode({format => 1, name => 'tool', title => 'Tool', page => 'page.js', highlighter => {grammar => 'g.json'}}));
    write_file($user, 'tool/page.js',       "export const pageApi = 1;\n");
    write_file($user, 'tool/g.json',        "{}\n");
    write_file($user, 'tool/notes.txt',     "not served\n");
    my $languages = Review::Helper::Languages->new(user_dirs => [$user]);

    my $repo = make_repo();
    commit_file(
        $repo, 'Scripts',
        'bin/run'   => "#!/usr/bin/env perl\nprint 1;\n",
        'bin/same'  => "#!/usr/bin/env perl\nprint 1;\n",
        'bin/build' => "#!/usr/bin/tool\n",
        'bin/blob'  => "#!/bin/sh\n\0",
        'Toolfile'  => "x\n",
        'lib/A.pm'  => "package A;\n",
        'logo.png'  => 'png',
    );
    make_review($repo, 'r', head => 'main');
    my $server = Plack::Test->create(Review::Helper::Server->new(store => Review::Helper::Store->find(Review::Helper::VCS->detect($repo), 'r'), languages => $languages)->to_app);
    my $get    = sub ($path) { $server->request(GET "$HOST$path") };

    my %kinds = map { ($_->{path} => $_->{kind}) } @{json_decode($get->('/api/tree?rev=HEAD')->content)->{files}};
    is(
        \%kinds,
        {'bin/run' => 'perl', 'bin/same' => 'perl', 'bin/build' => 'tool', 'bin/blob' => 'text', Toolfile => 'tool', 'lib/A.pm' => 'perl', 'logo.png' => 'image'},
        'each file\'s kind: by name, extension, #! line (not in binary content), else text',
    );

    my $list = json_decode($get->('/api/languages')->content);
    my %sets = map { ($_->{name} => $_->{set}) } @{$list->{languages}};
    is([$list->{format}, $sets{tool}, $sets{perl}, $list->{problems}], [1, 'user', 'shipped', []], 'GET /api/languages: the plugins loaded, and no problems');
    my ($tool) = grep { $_->{name} eq 'tool' } @{$list->{languages}};
    is($tool, {name => 'tool', set => 'user', files => {names => ['Toolfile'], interpreters => ['tool']}, manifest => D(), render => undef, data_only => F()}, 'a plugin as the page gets it');

    my %paths = (
        '/languages/tool/page.js'             => [200, 'text/javascript; charset=utf-8'],
        '/languages/tool/g.json'              => [200, 'application/json; charset=utf-8'],
        '/languages/tool/notes.txt'           => [404],
        '/languages/tool/language.json'       => [404],
        '/languages/tool/../tool/page.js'     => [404],
        '/languages/tool/%2e%2e/tool/page.js' => [404],
        '/languages/tool/'                    => [404],
        '/languages/nope/page.js'             => [404],
        '/languages/perl/language.json'       => [404],
    );
    for my $path (sort keys %paths) {
        my $res = $get->($path);
        is([$res->code, ($res->code == 200 ? $res->content_type . '; charset=utf-8' : ())], $paths{$path}, "GET $path");
    }
};

subtest file => sub {
    my $file = get_json("/api/file?rev=$c2&base=$c1&path=lib/Foo.pm");
    is([@{$file}{qw/path rev base blob kind content/}], ['lib/Foo.pm', $c2, $c1, $blob2, 'perl', $FOO_V2], 'the file at the revision');
    is($file->{breakdown}[0]{name},                     'greet',                                           'with its breakdown');
    like($file->{docs}{greet}, qr{<p>Says <i>hi</i>\.</p>}, 'and its blocks\' POD rendered by the perl plugin');
    is($file->{docs}{name},                 undef,             'a block with no docs has none');
    is([@{$file->{old}}{qw/blob content/}], [$blob1, $FOO_V1], 'as it was at the base');
    is($file->{old}{breakdown},             undef,             'which has no breakdown');
    is($file->{hunks}[0]{old_start},        D(),               'the diff between them');

    my $plain = get_json("/api/file?rev=$c2&path=lib/Foo.pm");
    is([$plain->{old}, $plain->{hunks}], [undef, []], 'as it is: no base, no diff');

    my $gone = get_json("/api/file?rev=$c2&base=$c0&path=gone.txt");
    is([$gone->{blob}, $gone->{old}{content}], [undef, "bye\n"], 'a deleted file, by its old side');

    is(get_json("/api/file?rev=$c2&path=share/logo.png")->{kind},    'image',         'an image');
    is(get_json("/api/file?rev=$c2&path=share/logo.png")->{content}, undef,           'has no text');
    is(get_json("/api/file?rev=$c2&path=data.bin")->{binary},        T(),             'binary content');
    is(get_json("/api/file?rev=$c2&path=notes.txt")->{content},      "caf\x{fffd}\n", 'text that is not UTF-8 decodes with replacements');

    is(request(GET "$HOST/api/file?rev=$c2&path=nope")->code,                                  404, 'no such file');
    is(request(GET "$HOST/api/file?rev=$c2")->code,                                            400, 'needs a path');
    is(request(GET "$HOST/api/file?rev=$c2&path=../x")->code,                                  400, 'a safe path');
    is(request(GET "$HOST/api/file?rev=$c2&base=$c1&path=lib/Foo.pm&old_path=lib/../x")->code, 400, 'a safe old path');
    is(request(GET "$HOST/api/file?rev=$c2&path=lib")->code,                                   404, 'a directory is no file');
    is(request(GET "$HOST/api/file?rev=$c2&base=$c1&path=lib")->code,                          404, 'at either revision');

    my $mock = mock 'Review::Helper::VCS::Git' => (override => [resolve => sub { die "git rev-parse failed: broken\n" }]);
    my $res;
    my $warnings = warnings { $res = request(GET "$HOST/api/file?rev=$c2&path=lib/Foo.pm") };
    is($res->code, 500, 'a git failure other than an unknown revision is an internal error');
};

subtest docs => sub {
    # Plugins of a scratch user set: one whose render command writes HTML
    # a sanitizer would have work on, one that fails a block, one that is too
    # slow.
    my $user   = tempdir(CLEANUP => 1);
    my $plugin = sub ($name, $script, %more) {
        write_file($user, "$name/files.json",    json_encode({extensions => [".$name"]}));
        write_file($user, "$name/language.json", json_encode({format     => 1, name => $name, title => $name, docs => [{format => 'x', rendered_by => 'backend', examples => undef}], render => {command => ['./r'], %more}}));
        write_file($user, "$name/r",             "#!$^X\nbinmode STDIN;\nbinmode STDOUT;\nexit 0 if \$ARGV[0] eq 'check';\n$script");
        chmod(0755, "$user/$name/r") or die "chmod: $!";
    };
    my $read = 'my @f; while (defined(my $n = <STDIN>)) { chomp $n; read(STDIN, my $b, $n); push @f => $b } my ($path, $rev, %blocks) = @f;';
    $plugin->(dirty  => $read . q{my $h = qq{<p onclick="x">$path\@$rev <a href="javascript:y" data-ref="R" title="t">r</a></p><script>z</script><img src=x>}; print "ok\n", length($h), "\n", $h; print "none\n" for 2 .. keys %blocks;});
    $plugin->(broken => $read . q{print "error\n4\nnope", "ok\n8\n<b>b</b>";});
    $plugin->(slow   => 'sleep 30;', timeout => 1);
    write_file($user, 'quiet/files.json',    json_encode({extensions => ['.quiet']}));
    write_file($user, 'quiet/language.json', json_encode({format     => 1, name => 'quiet', title => 'Quiet', render => {command => ['sh']}}));
    my $languages = Review::Helper::Languages->new(user_dirs => [$user]);

    my $repo = make_repo();
    my $text = "doc\ncode\nmore doc\n";
    my $head = commit_file($repo, 'Docs', map { ("x.$_" => $text) } qw/dirty broken slow quiet/);
    my $vcs  = Review::Helper::VCS->detect($repo);
    make_review($repo, 'r', head => 'main');
    write_file($repo, 'reviews/breakdowns/' . $vcs->file_id($head, 'x.dirty') . '.json', json_encode([{name => 'one', lines => [[2, 2]], doc_lines => [[1, 1], [3, 3]]}, {name => 'two', lines => [[2, 2]], doc_lines => [[1, 1]]}, {name => 'code', lines => [[2, 2]]}]));
    my $store = Review::Helper::Store->find($vcs, 'r');
    my $docs  = sub ($path, %opts) {
        my $test = Plack::Test->create(Review::Helper::Server->new(store => $store, languages => $languages, %opts)->to_app);
        my $data;
        my $warnings = warnings { $data = json_decode($test->request(GET "$HOST/api/file?rev=$head&path=$path")->content) };
        return ($data->{docs}, $warnings);
    };

    my ($got, $warnings) = $docs->('x.dirty');
    is($got,      {one => qq{<p onclick="x">x.dirty\@$head <a href="javascript:y" data-ref="R" title="t">r</a></p><script>z</script><img src=x>}}, 'rendered by the file\'s plugin, given the path and revision; sent as it wrote it (the page sanitizes); "none" leaves a block out');
    is($warnings, [],                                                                                                                              'nothing to say');

    my $moved = commit_file($repo, 'Moved', 'x.dirty' => undef, 'y.dirty' => $text);
    my $sides = json_decode(Plack::Test->create(Review::Helper::Server->new(store => $store, languages => $languages)->to_app)->request(GET "$HOST/api/file?rev=$moved&base=$head&path=y.dirty&old_path=x.dirty")->content);
    like([$sides->{docs}{one}, $sides->{old}{docs}{one}], [qr{\A<p onclick="x">y\.dirty\@$moved }, qr{\A<p onclick="x">x\.dirty\@$head }], 'each side in a run of its own, with its path and revision');

    write_file($repo, 'reviews/breakdowns/' . $vcs->file_id($head, "x.$_") . '.json', json_encode([{name => 'a', lines => [[2, 2]], doc_lines => [[1, 1]]}, {name => 'b', lines => [[2, 2]], doc_lines => [[3, 3]]}])) for qw/broken slow quiet/;
    ($got, $warnings) = $docs->('x.broken');
    is($got, {b => '<b>b</b>'}, 'an error record leaves only its block out');
    like($warnings, [qr/no docs for 'a' in x\.broken at $head: nope/], 'and the server says why');

    my $start = time;
    ($got, $warnings) = $docs->('x.slow');
    is($got, undef, 'a render that passes its timeout sends no docs');
    like($warnings, [qr/no docs for x\.slow at $head: the slow plugin's render did not finish within 1 seconds/], 'and the server says so');
    ok(time - $start < 10, 'stopped at its timeout');

    ($got, $warnings) = $docs->('x.quiet');
    is([$got, $warnings], [undef, []], 'a plugin whose docs are not the backend\'s sends none');
};

subtest broken_files => sub {
    my $guide = "$dir/reviews/r/guide.json";
    my $saved = do { local (@ARGV, $/) = ($guide); <> };
    my $data;

    write_file($dir, 'reviews/r/guide.json', '[{');
    my $warnings = warnings { $data = get_json('/api/review') };
    is($data->{guide}, [], 'a guide that does not parse is served as none');
    like($warnings, [qr/Skipping guide\.json/], 'and the server says it skipped it');

    write_file($dir, 'reviews/r/guide.json', '{"steps":[]}');
    $warnings = warnings { $data = get_json('/api/review') };
    is($data->{guide}, [], 'so is one that is not a list');
    write_file($dir, 'reviews/r/guide.json', $saved);

    my $breakdown = "$dir/reviews/breakdowns/$blob1.json";
    write_file($dir, "reviews/breakdowns/$blob1.json", '[{');
    $warnings = warnings { $data = get_json("/api/file?rev=$c1&path=lib/Foo.pm") };
    is([$data->{content}, $data->{breakdown}, $data->{docs}], [$FOO_V1, undef, undef], 'a breakdown that does not parse is served as none');
    like($warnings, [qr/Skipping the breakdown of $blob1/], 'and the server says it skipped it');
    unlink($breakdown) or die "Cannot remove $breakdown: $!";
};

subtest comments => sub {
    my ($code, $res) = post_json('/api/comment', {body => 'Why?'});
    is($code, 200, 'a comment on the review');
    my $top = $res->{id};
    is($store->comment($top), {id => $top, time => D(), author => $ANN, body => 'Why?'}, 'stored with the reviewer');

    ($code, $res) = post_json('/api/comment', {body => 'And?', parent => $top});
    is($store->comment($res->{id})->{parent}, $top, 'a reply');

    ($code, $res) = post_json('/api/comment', {body => 'Explain', kind => 'explain', anchor => {path => 'lib/Foo.pm', blob => $blob2, lines => [[10, 12]], block => 'greet'}});
    is($store->comment($res->{id})->{anchor}, {path => 'lib/Foo.pm', blob => $blob2, lines => [[10, 12]], block => 'greet'}, 'on lines and a block');

    ($code, $res) = post_json('/api/comment', {body => 'Fine.', anchor => {note => $note}});
    is($store->comment($res->{id})->{anchor}, {note => $note}, 'on a note');
    is([map { $_->{reviewer} } @{$store->seen->{$note}}], [$ANN], 'which marks it seen');

    my %bad = (
        'no body'         => {},
        'a bad kind'      => {body => 'x', kind   => 'rant'},
        'no such parent'  => {body => 'x', parent => 'nope'},
        'no such note'    => {body => 'x', anchor => {note => 'nope'}},
        'no such content' => {body => 'x', anchor => {path => 'a', blob => '0' x 40}},
        'bad lines'       => {body => 'x', anchor => {path => 'a', blob => $blob2, lines => [[3, 1]]}},
    );
    for my $name (sort keys %bad) {
        ($code) = post_json('/api/comment', $bad{$name});
        is($code, 400, "$name is refused");
    }

    ($code) = post_json("/api/comment/$top", {body => 'Why, really?', status => 'resolved'});
    is($code,                                       200,                          'the author edits');
    is([@{$store->comment($top)}{qw/body status/}], ['Why, really?', 'resolved'], 'body and status');
    ($code) = post_json("/api/comment/$top", {status => 'maybe'});
    is($code, 400, 'a known status');
    ($code) = post_json('/api/comment/nope', {body => 'x'});
    is($code, 404, 'no such comment');

    my $bob = $store->add_comment(author => 'Bob', body => 'Mine.');
    ($code, $res) = post_json("/api/comment/$bob", {body => 'Changed.'});
    is([$code, $res->{error}], [403, 'Only Bob can edit this comment'], 'nobody else edits');
};

subtest seen => sub {
    my ($code, $res) = post_json('/api/seen', {note => $note, seen => Cpanel::JSON::XS::false()});
    is([$code, $res], [200, {seen => []}], 'unseen');
    ($code, $res) = post_json('/api/seen', {note => $note, seen => Cpanel::JSON::XS::true()});
    is($res->{seen}, [{reviewer => $ANN, time => D()}], 'seen');
    ($code) = post_json('/api/seen', {note => 'nope', seen => Cpanel::JSON::XS::true()});
    is($code, 404, 'no such note');
    ($code) = post_json('/api/seen', {note => $note, seen => 1});
    is($code, 400, 'seen is a boolean');
};

subtest seen_file => sub {
    my ($code, $res) = post_json('/api/seen', {file => $blob1, seen => Cpanel::JSON::XS::true()});
    is([$code, $res], [200, {seen => [{reviewer => $ANN, time => D()}]}], 'a file content viewed');
    my $first = $res->{seen};
    ($code, $res) = post_json('/api/seen', {file => $blob1, seen => Cpanel::JSON::XS::true()});
    is($res->{seen},                          $first,             'a mark already there keeps its time');
    is(get_json('/api/review')->{seen_files}, {$blob1 => $first}, 'GET /api/review gives it, by blob');
    is($store->seen_files->{$blob2},          undef,              'another content of the file is not viewed');

    ($code, $res) = post_json('/api/seen', {file => $blob1, seen => Cpanel::JSON::XS::false()});
    is([$code, $res], [200, {seen => []}], 'not viewed again');

    ($code) = post_json('/api/seen', {file => 'f' x 40, seen => Cpanel::JSON::XS::true()});
    is($code, 404, 'a blob not in the repository');
    ($code) = post_json('/api/seen', {file => substr($blob1, 0, 12), seen => Cpanel::JSON::XS::true()});
    is($code, 404, 'only a whole blob id');
    ($code) = post_json('/api/seen', {file => $c1, seen => Cpanel::JSON::XS::true()});
    is($code, 404, 'a commit is no file content');
    ($code) = post_json('/api/seen', {file => $blob1, seen => 1});
    is($code, 400, 'seen is a boolean');
    ($code, $res) = post_json('/api/seen', {file => $blob1, note => $note, seen => Cpanel::JSON::XS::true()});
    is([$code, $res->{error}], [400, "Give 'note' or 'file', not both"], 'a note or a file');
};

subtest archive => sub {
    my $top    = $store->add_comment(author => 'Bob', body => 'Old talk.');
    my $re     = $store->add_comment(author => 'Bob', body => 'Reply.', parent => $top);
    my ($code) = post_json('/api/archive', {comment => $top, archived => Cpanel::JSON::XS::true()});
    is($code, 200, 'anyone archives a thread');
    is($store->comment($top)->{archived}, {time => D(), by => $ANN}, 'marked by the reviewer');
    ($code) = post_json('/api/archive', {comment => $top, archived => Cpanel::JSON::XS::false()});
    is([$code, $store->comment($top)->{archived}], [200, undef], 'and restores it');
    ($code) = post_json('/api/archive', {comment => $re, archived => Cpanel::JSON::XS::true()});
    is($code, 400, 'not a reply');
    ($code) = post_json('/api/archive', {comment => 'nope', archived => Cpanel::JSON::XS::true()});
    is($code, 404, 'no such comment');
};

subtest construction => sub {
    like(dies { Review::Helper::Server->new }, qr/'store' is a required attribute/, 'needs a review');
};

done_testing;
