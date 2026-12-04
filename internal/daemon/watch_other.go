//go:build !windows && !darwin && !linux

package daemon

func startConfigWatcher(_ []string, _ func()) (func(), bool) {
	return func() {}, false
}
