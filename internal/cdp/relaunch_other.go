//go:build !darwin

package cdp

import "errors"

func probeDarwinHostProcs(string) []HostProc { return nil }

func ExecuteRelaunchHost(int, string) error {
	return errors.New("relaunch-host is only supported on macOS")
}
