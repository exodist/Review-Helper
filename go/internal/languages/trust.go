package languages

import (
	"bytes"
	"cmp"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"time"
)

// TrustRecord is the trust record (standards/PLUGINS.md, 7.3.3): the
// repository plugins the human trusts and the choices they made in
// conflicts, in $XDG_CONFIG_HOME/review-helper/trusted.json. Rewriting it
// keeps every field and entry it does not know.
type TrustRecord struct {
	Path    string
	Trusted []TrustEntry
	Choices []ChoiceEntry

	fields  map[string]json.RawMessage // the file's own fields, as written
	trusted []json.RawMessage          // its trusted entries, as written
	choices []json.RawMessage          // its choices entries, as written
}

// TrustEntry is one entry of the record's trusted list.
type TrustEntry struct {
	Hash       string   `json:"hash"`
	Plugin     string   `json:"plugin"`
	Repository []string `json:"repository"`
	Time       int64    `json:"time"`
}

// ChoiceEntry is one entry of the record's choices list.
type ChoiceEntry struct {
	Hash       string         `json:"hash"`
	Installed  []InstalledRef `json:"installed"`
	Plugin     string         `json:"plugin"`
	Repository []string       `json:"repository"`
	Time       int64          `json:"time"`
	Use        Use            `json:"use"`
}

// InstalledRef names an installed plugin a choice was made against.
type InstalledRef struct {
	Hash   string `json:"hash"`
	Plugin string `json:"plugin"`
	Set    Set    `json:"set"`
}

// Use is the human's answer to a conflict: which side is used.
type Use string

// The answers.
const (
	UseRepository Use = "repository"
	UseInstalled  Use = "installed"
)

// RecordPath is the trust record's file: under $XDG_CONFIG_HOME, else
// $HOME/.config; "" with neither.
func RecordPath() string {
	dir := configDir()
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, "review-helper", "trusted.json")
}

// ReadRecord reads the trust record at path; a missing file is an empty
// record. A file that does not parse is an error.
func ReadRecord(path string) (*TrustRecord, error) {
	r := &TrustRecord{Path: path, fields: map[string]json.RawMessage{}}
	if path == "" {
		return r, nil
	}
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return r, nil
	}
	if err != nil {
		return nil, fmt.Errorf("the trust record %s: %w", path, err)
	}
	if json.Unmarshal(data, &r.fields) != nil || r.fields == nil {
		return nil, fmt.Errorf("the trust record %s does not parse as a JSON object", path)
	}
	for key, list := range map[string]*[]json.RawMessage{"trusted": &r.trusted, "choices": &r.choices} {
		raw, ok := r.fields[key]
		if !ok || string(raw) == "null" {
			continue
		}
		if json.Unmarshal(raw, list) != nil {
			return nil, fmt.Errorf("the trust record %s: its %s is not a list", path, key)
		}
	}
	// An entry that does not fit its shape is kept as written, and
	// matches nothing.
	for _, raw := range r.trusted {
		var e TrustEntry
		if json.Unmarshal(raw, &e) == nil {
			r.Trusted = append(r.Trusted, e)
		}
	}
	for _, raw := range r.choices {
		var e ChoiceEntry
		if json.Unmarshal(raw, &e) == nil {
			r.Choices = append(r.Choices, e)
		}
	}
	return r, nil
}

// Trusts reports whether an entry trusts the plugin of that repository
// with that content hash.
func (r *TrustRecord) Trusts(repository []string, plugin, hash string) bool {
	return slices.ContainsFunc(r.Trusted, func(e TrustEntry) bool {
		return e.Plugin == plugin && e.Hash == hash && slices.Equal(e.Repository, repository)
	})
}

// Choice is the answer recorded for the repository plugin against exactly
// these installed plugins, "" for none.
func (r *TrustRecord) Choice(repository []string, plugin, hash string, installed []InstalledRef) Use {
	var use Use
	for _, e := range r.Choices {
		if e.Plugin == plugin && e.Hash == hash && slices.Equal(e.Repository, repository) && sameInstalled(e.Installed, installed) {
			use = e.Use // the last one written wins
		}
	}
	if use != UseRepository && use != UseInstalled {
		return ""
	}
	return use
}

func sameInstalled(a, b []InstalledRef) bool {
	a, b = slices.Clone(a), slices.Clone(b)
	order := func(x, y InstalledRef) int {
		return cmp.Or(cmp.Compare(x.Plugin, y.Plugin), cmp.Compare(x.Set, y.Set), cmp.Compare(x.Hash, y.Hash))
	}
	slices.SortFunc(a, order)
	slices.SortFunc(b, order)
	return slices.Equal(a, b)
}

// AddTrust records trust in the plugin, replacing an entry for the same
// repository, plugin and hash, and writes the record.
func (r *TrustRecord) AddTrust(repository []string, plugin, hash string) error {
	e := TrustEntry{Repository: repository, Plugin: plugin, Hash: hash, Time: time.Now().Unix()}
	list, err := r.replace(r.trusted, e, func(raw json.RawMessage) bool {
		var old TrustEntry
		return json.Unmarshal(raw, &old) == nil && old.Plugin == plugin && old.Hash == hash && slices.Equal(old.Repository, repository)
	})
	if err != nil {
		return err
	}
	return r.write("trusted", list)
}

// AddChoice records the human's answer for the repository plugin against
// the installed plugins, replacing an entry for the same repository,
// plugin and hash, and writes the record.
func (r *TrustRecord) AddChoice(repository []string, plugin, hash string, installed []InstalledRef, use Use) error {
	e := ChoiceEntry{Repository: repository, Plugin: plugin, Hash: hash, Installed: installed, Use: use, Time: time.Now().Unix()}
	list, err := r.replace(r.choices, e, func(raw json.RawMessage) bool {
		var old ChoiceEntry
		return json.Unmarshal(raw, &old) == nil && old.Plugin == plugin && old.Hash == hash && slices.Equal(old.Repository, repository)
	})
	if err != nil {
		return err
	}
	return r.write("choices", list)
}

// replace is the list without the entries same matches, and with e added.
func (r *TrustRecord) replace(list []json.RawMessage, e any, same func(json.RawMessage) bool) ([]json.RawMessage, error) {
	data, err := json.Marshal(e)
	if err != nil {
		return nil, err
	}
	kept := slices.DeleteFunc(slices.Clone(list), same)
	return append(kept, data), nil
}

// write writes the record with the list key replaced: pretty-printed with
// sorted keys, to a file beside it renamed into place.
func (r *TrustRecord) write(key string, list []json.RawMessage) error {
	if r.Path == "" {
		return errors.New("no place for the trust record: neither XDG_CONFIG_HOME nor HOME is set")
	}
	fields := make(map[string]json.RawMessage, len(r.fields)+2)
	for k, v := range r.fields {
		fields[k] = v
	}
	if _, ok := fields["format"]; !ok {
		fields["format"] = json.RawMessage("1")
	}
	data, err := json.Marshal(list)
	if err != nil {
		return err
	}
	fields[key] = data
	out, err := json.Marshal(fields)
	if err != nil {
		return err
	}
	var pretty bytes.Buffer
	if err := json.Indent(&pretty, out, "", "  "); err != nil {
		return err
	}
	pretty.WriteByte('\n')

	dir := filepath.Dir(r.Path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("the trust record: %w", err)
	}
	tmp, err := os.CreateTemp(dir, ".trusted-*.json")
	if err != nil {
		return fmt.Errorf("the trust record: %w", err)
	}
	defer os.Remove(tmp.Name()) // a no-op once renamed
	if _, err := tmp.Write(pretty.Bytes()); err != nil {
		tmp.Close()
		return fmt.Errorf("the trust record: %w", err)
	}
	if err := tmp.Chmod(0o644); err != nil {
		tmp.Close()
		return fmt.Errorf("the trust record: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("the trust record: %w", err)
	}
	if err := os.Rename(tmp.Name(), r.Path); err != nil {
		return fmt.Errorf("the trust record: %w", err)
	}
	return nil
}
