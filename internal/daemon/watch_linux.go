//go:build linux

package daemon

import (
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sys/unix"
)

func isIgnoredWatchDirName(name string) bool {
	return strings.HasPrefix(name, ".") || strings.HasPrefix(name, "_")
}

// startConfigWatcher watches directories holding config.json/custom.css/state.json and
// user/themes/<id>/ + store/themes/<id>/ via Linux inotify so external edits, atomic swaps,
// and MoveToTrash uninstalls trigger Sync immediately without leaking watches into Trash.
func startConfigWatcher(dirs []string, onChange func(), _ ...string) (func(), bool) {
	const mask = unix.IN_CLOSE_WRITE |
		unix.IN_MOVED_FROM |
		unix.IN_MOVED_TO |
		unix.IN_CREATE |
		unix.IN_DELETE |
		unix.IN_DELETE_SELF |
		unix.IN_MOVE_SELF |
		unix.IN_MODIFY |
		unix.IN_ATTRIB

	ifd, err := unix.InotifyInit1(unix.IN_CLOEXEC | unix.IN_NONBLOCK)
	if err != nil {
		return func() {}, false
	}

	pathToWD := map[string]int{}
	wdToPath := map[int]string{}

	removeWatch := func(p string, wd int) {
		_, _ = unix.InotifyRmWatch(ifd, uint32(wd))
		delete(wdToPath, wd)
		if cur, ok := pathToWD[p]; ok && cur == wd {
			delete(pathToWD, p)
		}
	}

	addWatch := func(rawDir string, active map[string]bool) {
		if strings.TrimSpace(rawDir) == "" {
			return
		}
		dir := filepath.Clean(rawDir)
		fi, statErr := os.Lstat(dir)
		if statErr != nil || !fi.IsDir() || fi.Mode()&os.ModeSymlink != 0 {
			return
		}
		wd, wErr := unix.InotifyAddWatch(ifd, dir, mask)
		if wErr != nil {
			return
		}
		if oldWD, had := pathToWD[dir]; had && oldWD != wd {
			removeWatch(dir, oldWD)
		}
		pathToWD[dir] = wd
		wdToPath[wd] = dir
		active[dir] = true
	}

	syncDirWatches := func() {
		active := make(map[string]bool, len(pathToWD)+8)
		for _, rawDir := range dirs {
			if strings.TrimSpace(rawDir) == "" {
				continue
			}
			dir := filepath.Clean(rawDir)
			addWatch(dir, active)

			base := filepath.Base(dir)
			themesRoot := ""
			switch base {
			case "themes":
				themesRoot = dir
			case "user", "store":
				themesRoot = filepath.Join(dir, "themes")
				addWatch(themesRoot, active)
			}
			if themesRoot == "" {
				continue
			}
			if subs, rErr := os.ReadDir(themesRoot); rErr == nil {
				for _, e := range subs {
					name := e.Name()
					if isIgnoredWatchDirName(name) || !e.IsDir() {
						continue
					}
					addWatch(filepath.Join(themesRoot, name), active)
					addWatch(filepath.Join(themesRoot, name, "slots"), active)
				}
			}
		}
		for p, wd := range pathToWD {
			if !active[p] {
				removeWatch(p, wd)
			}
		}
	}

	syncDirWatches()
	if len(pathToWD) == 0 {
		_ = unix.Close(ifd)
		return func() {}, false
	}

	var stopPipe [2]int
	if err := unix.Pipe2(stopPipe[:], unix.O_CLOEXEC|unix.O_NONBLOCK); err != nil {
		_ = unix.Close(ifd)
		return func() {}, false
	}

	var stopped atomic.Bool
	done := make(chan struct{})
	go func() {
		defer close(done)
		defer func() {
			_ = unix.Close(ifd)
			_ = unix.Close(stopPipe[0])
			_ = unix.Close(stopPipe[1])
		}()

		var (
			debounceMu sync.Mutex
			debounce   *time.Timer
		)
		cancelDebounce := func() {
			debounceMu.Lock()
			if debounce != nil {
				debounce.Stop()
				debounce = nil
			}
			debounceMu.Unlock()
		}
		defer cancelDebounce()

		buf := make([]byte, 4096)
		pollFds := []unix.PollFd{
			{Fd: int32(stopPipe[0]), Events: unix.POLLIN},
			{Fd: int32(ifd), Events: unix.POLLIN},
		}

		for {
			pollFds[0].Revents = 0
			pollFds[1].Revents = 0
			n, pErr := unix.Poll(pollFds, -1)
			if pErr != nil {
				if pErr == unix.EINTR {
					continue
				}
				return
			}
			if n <= 0 {
				continue
			}
			if pollFds[0].Revents&(unix.POLLIN|unix.POLLHUP|unix.POLLERR) != 0 {
				return
			}
			if pollFds[1].Revents&(unix.POLLERR|unix.POLLNVAL) != 0 {
				return
			}
			if pollFds[1].Revents&unix.POLLIN == 0 {
				continue
			}

			gotEvent := false
			for {
				rn, rErr := unix.Read(ifd, buf)
				if rn > 0 {
					offset := 0
					for offset+unix.SizeofInotifyEvent <= rn {
						wd := int(int32(binary.NativeEndian.Uint32(buf[offset : offset+4])))
						evMask := binary.NativeEndian.Uint32(buf[offset+4 : offset+8])
						nameLen := int(binary.NativeEndian.Uint32(buf[offset+12 : offset+16]))
						offset += unix.SizeofInotifyEvent + nameLen
						if evMask&unix.IN_IGNORED != 0 {
							if p, ok := wdToPath[wd]; ok {
								delete(wdToPath, wd)
								if pathToWD[p] == wd {
									delete(pathToWD, p)
								}
							}
							continue
						}
						gotEvent = true
						if evMask&(unix.IN_DELETE_SELF|unix.IN_MOVE_SELF) != 0 {
							if p, ok := wdToPath[wd]; ok {
								removeWatch(p, wd)
							} else {
								_, _ = unix.InotifyRmWatch(ifd, uint32(wd))
							}
						}
					}
					continue
				}
				if rErr == unix.EINTR {
					continue
				}
				break
			}
			if !gotEvent {
				continue
			}
			syncDirWatches()
			// Coalesce atomic temp-write + rename bursts into one Sync wake.
			debounceMu.Lock()
			if debounce != nil {
				debounce.Stop()
			}
			debounce = time.AfterFunc(30*time.Millisecond, func() {
				if !stopped.Load() {
					onChange()
				}
			})
			debounceMu.Unlock()
		}
	}()

	var once sync.Once
	return func() {
		once.Do(func() {
			stopped.Store(true)
			_, _ = unix.Write(stopPipe[1], []byte{1})
			<-done
		})
	}, true
}
