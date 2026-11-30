//go:build unix

package languages

import (
	"os/exec"
	"syscall"
)

// ownProcessGroup runs cmd in a process group of its own, and stops the
// whole group when its context ends, so a command that started others
// (a shell running a program) is stopped with them.
func ownProcessGroup(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	cmd.Cancel = func() error { return syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL) }
}
