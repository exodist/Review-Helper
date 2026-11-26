package cli

import (
	"flag"
	"fmt"
	"slices"
	"strings"
	"unicode/utf8"
)

// option is one of a command's options, bound to the field it sets.
type option struct {
	name  string // without the leading "--"
	usage string
	value flag.Value
	// asGiven takes the value's bytes as they are (a command to run),
	// rather than as text, which must be UTF-8.
	asGiven bool
}

// text is a string option that knows whether it was given.
type text struct {
	value string
	set   bool
}

func (t *text) String() string     { return t.value }
func (t *text) Set(s string) error { t.value, t.set = s, true; return nil }

// toggle is an option that takes no value.
type toggle bool

func (t *toggle) String() string   { return fmt.Sprint(bool(*t)) }
func (t *toggle) Set(string) error { *t = true; return nil }
func (t *toggle) IsBoolFlag() bool { return true }

// texts is an option that may be given more than once.
type texts []string

func (t *texts) String() string     { return strings.Join(*t, ",") }
func (t *texts) Set(s string) error { *t = append(*t, s); return nil }

// parseOptions sets the options found in args and returns the other
// arguments, in order. Options may come anywhere, as --name value or
// --name=value; "--" ends them, and a lone "-" (standard input) is an
// argument that ends them too.
func parseOptions(opts []option, args []string) ([]string, error) {
	var rest []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		switch {
		case arg == "--":
			return append(rest, args[i+1:]...), nil
		case arg == "-":
			return append(rest, args[i:]...), nil
		case !strings.HasPrefix(arg, "-"):
			rest = append(rest, arg)
			continue
		}
		spelled, value, inline := strings.Cut(arg, "=")
		name, isLong := strings.CutPrefix(spelled, "--")
		idx := slices.IndexFunc(opts, func(o option) bool { return o.name == name })
		if !isLong {
			idx = -1
		}
		if idx < 0 {
			return nil, fmt.Errorf("'%s' is not a valid option", spelled)
		}
		opt := opts[idx]
		if b, ok := opt.value.(interface{ IsBoolFlag() bool }); ok && b.IsBoolFlag() {
			if inline {
				return nil, fmt.Errorf("'%s' takes no value", spelled)
			}
			value = "true"
		} else if !inline {
			if i+1 >= len(args) {
				return nil, fmt.Errorf("'%s' needs a value", spelled)
			}
			i++
			value = args[i]
		}
		if !opt.asGiven && !utf8.ValidString(value) {
			return nil, fmt.Errorf("the value of --%s is not valid UTF-8", name)
		}
		if err := opt.value.Set(value); err != nil {
			return nil, fmt.Errorf("%s: %w", spelled, err)
		}
	}
	return rest, nil
}
