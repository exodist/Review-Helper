package languages

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestRecordPath(t *testing.T) {
	tests := []struct {
		xdg, home, want string
	}{
		{"/x", "/h", "/x/review-helper/trusted.json"},
		{"relative", "/h", "/h/.config/review-helper/trusted.json"},
		{"", "/h", "/h/.config/review-helper/trusted.json"},
		{"", "", ""},
	}
	for _, tt := range tests {
		t.Setenv("XDG_CONFIG_HOME", tt.xdg)
		t.Setenv("HOME", tt.home)
		if got := RecordPath(); got != tt.want {
			t.Errorf("XDG_CONFIG_HOME=%q HOME=%q: %q, want %q", tt.xdg, tt.home, got, tt.want)
		}
	}
}

func TestReadRecord(t *testing.T) {
	dir := t.TempDir()
	tests := []struct {
		name, content string
		err           string
		trusted       int
		choices       int
	}{
		{"missing", "", "", 0, 0},
		{"empty object", `{}`, "", 0, 0},
		{"entries", `{"format":1,"trusted":[{"repository":["a"],"plugin":"p","hash":"h","time":1},{"x":1},{"repository":"a"}],"choices":[{"repository":["a"],"plugin":"p","hash":"h","installed":[],"use":"installed","time":1}]}`, "", 2, 1},
		{"not JSON", `{ not`, "does not parse", 0, 0},
		{"not an object", `[]`, "does not parse", 0, 0},
		{"trusted not a list", `{"trusted":{}}`, "its trusted is not a list", 0, 0},
	}
	for _, tt := range tests {
		file := filepath.Join(dir, strings.ReplaceAll(tt.name, " ", "-")+".json")
		if tt.content != "" {
			if err := os.WriteFile(file, []byte(tt.content), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		r, err := ReadRecord(file)
		if tt.err != "" {
			if err == nil || !strings.Contains(err.Error(), tt.err) {
				t.Errorf("%s: %v, want %q", tt.name, err, tt.err)
			}
			continue
		}
		if err != nil || len(r.Trusted) != tt.trusted || len(r.Choices) != tt.choices {
			t.Errorf("%s: %v, %d trusted, %d choices", tt.name, err, len(r.Trusted), len(r.Choices))
		}
	}
}

func TestRecordMatches(t *testing.T) {
	file := filepath.Join(t.TempDir(), "trusted.json")
	content := `{"trusted":[{"repository":["r1","r2"],"plugin":"p","hash":"h","time":1}],
		"choices":[
			{"repository":["r1"],"plugin":"p","hash":"h","installed":[{"plugin":"a","set":"shipped","hash":"ha"},{"plugin":"b","set":"user","hash":"hb"}],"use":"repository","time":1},
			{"repository":["r1"],"plugin":"q","hash":"h","installed":[{"plugin":"a","set":"shipped","hash":"ha"}],"use":"maybe","time":1}]}`
	if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
	r, err := ReadRecord(file)
	if err != nil {
		t.Fatal(err)
	}
	trusts := []struct {
		repository []string
		plugin     string
		hash       string
		want       bool
	}{
		{[]string{"r1", "r2"}, "p", "h", true},
		{[]string{"r1"}, "p", "h", false},
		{[]string{"r1", "r2"}, "p", "other", false},
		{[]string{"r1", "r2"}, "q", "h", false},
	}
	for _, tt := range trusts {
		if got := r.Trusts(tt.repository, tt.plugin, tt.hash); got != tt.want {
			t.Errorf("Trusts(%v, %s, %s): %v", tt.repository, tt.plugin, tt.hash, got)
		}
	}
	a := InstalledRef{Plugin: "a", Set: Shipped, Hash: "ha"}
	b := InstalledRef{Plugin: "b", Set: User, Hash: "hb"}
	choices := []struct {
		name      string
		plugin    string
		installed []InstalledRef
		want      Use
	}{
		{"the same installed plugins", "p", []InstalledRef{a, b}, UseRepository},
		{"in another order", "p", []InstalledRef{b, a}, UseRepository},
		{"one fewer", "p", []InstalledRef{a}, ""},
		{"another joining", "p", []InstalledRef{a, b, {Plugin: "c", Set: User, Hash: "hc"}}, ""},
		{"a changed hash", "p", []InstalledRef{a, {Plugin: "b", Set: User, Hash: "new"}}, ""},
		{"another set", "p", []InstalledRef{a, {Plugin: "b", Set: Shipped, Hash: "hb"}}, ""},
		{"an answer that is neither", "q", []InstalledRef{a}, ""},
	}
	for _, tt := range choices {
		if got := r.Choice([]string{"r1"}, tt.plugin, "h", tt.installed); got != tt.want {
			t.Errorf("%s: %q, want %q", tt.name, got, tt.want)
		}
	}
}

func TestRecordWrites(t *testing.T) {
	file := filepath.Join(t.TempDir(), "sub", "trusted.json")
	r, err := ReadRecord(file)
	if err != nil {
		t.Fatal(err)
	}
	if err := r.AddTrust([]string{"r"}, "p", "h"); err != nil {
		t.Fatal(err)
	}
	var got struct {
		Format  int          `json:"format"`
		Trusted []TrustEntry `json:"trusted"`
	}
	data, _ := os.ReadFile(file)
	if json.Unmarshal(data, &got) != nil || got.Format != 1 || len(got.Trusted) != 1 || got.Trusted[0].Time == 0 {
		t.Errorf("a new record: %s", data)
	}
	if st, err := os.Stat(file); err != nil || st.Mode().Perm() != 0o644 {
		t.Errorf("its mode: %v %v", st, err)
	}

	// Fields and entries it does not know are kept; the same plugin and
	// hash is replaced.
	if err := os.WriteFile(file, []byte(`{"format":1,"x_mine":{"a":[1]},"trusted":[{"x_odd":true},{"repository":["r"],"plugin":"p","hash":"h","time":1}],"choices":[{"repository":["r"],"plugin":"p","hash":"h","installed":[],"use":"installed","time":1},{"repository":["r"],"plugin":"p","hash":"other","installed":[],"use":"installed","time":1}]}`), 0o644); err != nil {
		t.Fatal(err)
	}
	if r, err = ReadRecord(file); err != nil {
		t.Fatal(err)
	}
	if err := r.AddTrust([]string{"r"}, "p", "h"); err != nil {
		t.Fatal(err)
	}
	if r, err = ReadRecord(file); err != nil {
		t.Fatal(err)
	}
	if err := r.AddChoice([]string{"r"}, "p", "h", []InstalledRef{{Plugin: "perl", Set: Shipped, Hash: "hp"}}, UseRepository); err != nil {
		t.Fatal(err)
	}
	var all map[string]json.RawMessage
	data, _ = os.ReadFile(file)
	if err := json.Unmarshal(data, &all); err != nil {
		t.Fatal(err)
	}
	var trusted, choices []map[string]any
	_ = json.Unmarshal(all["trusted"], &trusted)
	_ = json.Unmarshal(all["choices"], &choices)
	switch {
	case string(all["x_mine"]) == "" || !strings.Contains(string(data), `"x_mine"`):
		t.Errorf("a field it does not know: %s", data)
	case len(trusted) != 2 || trusted[0]["x_odd"] != true || trusted[1]["plugin"] != "p" || trusted[1]["time"].(float64) == 1:
		t.Errorf("trusted: %v", trusted)
	case len(choices) != 2 || choices[0]["hash"] != "other" || choices[1]["use"] != "repository":
		t.Errorf("choices: %v", choices)
	}
	if strings.Contains(strings.Join(dirNames(t, filepath.Dir(file)), " "), ".trusted-") {
		t.Error("a temporary file is left")
	}
}

func dirNames(t *testing.T, dir string) []string {
	t.Helper()
	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, e := range entries {
		names = append(names, e.Name())
	}
	return names
}
