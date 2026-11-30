//go:build !unix

package languages

import "os/exec"

// ownProcessGroup leaves cmd as it is: plugins assume a POSIX system
// (standards/PLUGINS.md, 1), and elsewhere only the command itself is
// stopped at its timeout.
func ownProcessGroup(cmd *exec.Cmd) {}
