package diff

import (
	"reflect"
	"testing"
)

func n(i int) *int { return &i }

func TestParse(t *testing.T) {
	tests := []struct {
		name string
		text string
		want []Hunk
	}{
		{name: "no diff", text: "", want: []Hunk{}},
		{
			name: "binary",
			text: "diff --git a/x b/x\nBinary files a/x and b/x differ\n",
			want: []Hunk{},
		},
		{
			name: "a change with context",
			text: "diff --git a/f b/f\n--- a/f\n+++ b/f\n@@ -1,3 +1,3 @@ sub foo {\n one\n-two\n+TWO\n three\n",
			want: []Hunk{{OldStart: 1, OldCount: 3, NewStart: 1, NewCount: 3, Lines: []Line{
				{Type: " ", Text: "one", Old: n(1), New: n(1)},
				{Type: "-", Text: "two", Old: n(2)},
				{Type: "+", Text: "TWO", New: n(2)},
				{Type: " ", Text: "three", Old: n(3), New: n(3)},
			}}},
		},
		{
			name: "counts left out are one, and two hunks",
			text: "@@ -1 +1 @@\n-a\n+b\n@@ -9,0 +10,2 @@\n+c\n+d\n",
			want: []Hunk{
				{OldStart: 1, OldCount: 1, NewStart: 1, NewCount: 1, Lines: []Line{
					{Type: "-", Text: "a", Old: n(1)},
					{Type: "+", Text: "b", New: n(1)},
				}},
				{OldStart: 9, OldCount: 0, NewStart: 10, NewCount: 2, Lines: []Line{
					{Type: "+", Text: "c", New: n(10)},
					{Type: "+", Text: "d", New: n(11)},
				}},
			},
		},
		{
			name: "no newline at end of file markers are dropped",
			text: "@@ -1 +1 @@\n-a\n\\ No newline at end of file\n+a\n\\ No newline at end of file\n",
			want: []Hunk{{OldStart: 1, OldCount: 1, NewStart: 1, NewCount: 1, Lines: []Line{
				{Type: "-", Text: "a", Old: n(1)},
				{Type: "+", Text: "a", New: n(1)},
			}}},
		},
		{
			name: "a blank line inside a hunk is context whose space was stripped",
			text: "@@ -1,3 +1,3 @@\n a\n\n-b\n+c\n",
			want: []Hunk{{OldStart: 1, OldCount: 3, NewStart: 1, NewCount: 3, Lines: []Line{
				{Type: " ", Text: "a", Old: n(1), New: n(1)},
				{Type: " ", Text: "", Old: n(2), New: n(2)},
				{Type: "-", Text: "b", Old: n(3)},
				{Type: "+", Text: "c", New: n(3)},
			}}},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := Parse(tt.text)
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(got, tt.want) {
				t.Errorf("Parse:\n got %+v\nwant %+v", got, tt.want)
			}
		})
	}
}

func TestParseMalformed(t *testing.T) {
	if _, err := Parse("@@ -1 +1 @@\n?what\n"); err == nil {
		t.Error("a line that is no diff line inside a hunk is an error")
	}
}
