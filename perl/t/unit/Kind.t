# Test origin: AI
use v5.36;
use Test2::V0;

use Review::Helper::Kind;

my $CLASS = 'Review::Helper::Kind';

subtest is_image => sub {
    my %paths = (
        'logo.png'     => 1,
        'img/logo.PNG' => 1,
        'a.ico'        => 1,
        'photo.bmp'    => 1,
        '.png'         => 1,
        'a.svg'        => 0,
        'README'       => 0,
        'x.'           => 0,
        'a.png/README' => 0,
    );
    is($CLASS->is_image($_), $paths{$_}, "$_: " . ($paths{$_} ? 'an image' : 'not one')) for sort keys %paths;
    like(dies { $CLASS->is_image(undef) }, qr/needs a path/, 'needs a path');
};

subtest is_image_extension => sub {
    my %exts = ('.png' => 1, '.JPG' => 1, '.svg' => 0, '.min.png' => 0, 'png' => 0, '.' => 0);
    is($CLASS->is_image_extension($_), $exts{$_}, "$_: " . ($exts{$_} ? 'an image extension' : 'not one')) for sort keys %exts;
};

subtest is_binary => sub {
    is($CLASS->is_binary("package Foo;\n"),    0, 'text');
    is($CLASS->is_binary(''),                  0, 'empty');
    is($CLASS->is_binary("ab\0cd"),            1, 'a NUL early on');
    is($CLASS->is_binary(('x' x 8000) . "\0"), 0, 'a NUL past 8000 bytes');
};

subtest lines => sub {
    is($CLASS->lines(''),        [],            "empty");
    is($CLASS->lines("a\nb\n"),  ['a', 'b'],    "final newline");
    is($CLASS->lines("a\nb"),    ['a', 'b'],    "no final newline");
    is($CLASS->lines("a\n\n\n"), ['a', '', ''], "blank lines at the end");
};

done_testing;
