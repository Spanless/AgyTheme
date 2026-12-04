package cdp

import (
	"encoding/json"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Spanless/AgyTheme/internal/bundle"
	"github.com/Spanless/AgyTheme/internal/shared"
)

var RelaunchGuardFile = filepath.Join(shared.RuntimeDir(), "agytheme-cdp-relaunch-guard.json")

type HostProc struct {
	Pid            int     `json:"pid"`
	Channel        string  `json:"channel"`
	ElapsedSec     float64 `json:"elapsedSec"`
	AppPath        string  `json:"appPath"`
	ExePath        string  `json:"exePath"`
	Cmd            string  `json:"cmd,omitempty"`
	HasCdpFlag     bool    `json:"hasCdpFlag"`
	HasUpdatedFlag bool    `json:"hasUpdatedFlag"`
}

type RelaunchGuard struct {
	LastRelaunchAtMs   float64   `json:"lastRelaunchAtMs"`
	LastChannel        string    `json:"lastChannel,omitempty"`
	LastOldPid         int       `json:"lastOldPid,omitempty"`
	Reason             string    `json:"reason,omitempty"`
	HandledPids        []int     `json:"handledPids"`
	RecentRelaunchesMs []float64 `json:"recentRelaunchesMs,omitempty"`
}

const (
	RelaunchWindowMs = 60000.0
	// Cap automatic relaunches per window so an unflagged restart loop halts after two attempts.
	MaxRelaunchesPerWindow = 2
)

func recentRelaunches(guard RelaunchGuard, nowMs float64) int {
	times := guard.RecentRelaunchesMs
	if len(times) == 0 && guard.LastRelaunchAtMs > 0 {
		times = []float64{guard.LastRelaunchAtMs}
	}
	n := 0
	for _, t := range times {
		if t > 0 && nowMs-t < RelaunchWindowMs {
			n++
		}
	}
	return n
}

type Decision struct {
	Action       string  `json:"action"`
	Reason       string  `json:"reason"`
	MaxWindowSec float64 `json:"maxWindowSec,omitempty"`
	DeltaMs      float64 `json:"deltaMs,omitempty"`
}

func EvaluateColdStartDecision(proc *HostProc, hasActivePort, hasActiveWal bool, guard RelaunchGuard, nowMs float64, isIgnored bool) Decision {
	return evaluateColdStart(proc, hasActivePort, hasActiveWal, guard, nowMs, isIgnored, 0)
}

func isCooldownActive(pid int, guard RelaunchGuard, nowMs float64) bool {
	for _, p := range guard.HandledPids {
		if p != 0 && p == pid {
			return true
		}
	}
	return recentRelaunches(guard, nowMs) >= MaxRelaunchesPerWindow
}

func evaluateColdStart(proc *HostProc, hasActivePort, hasActiveWal bool, guard RelaunchGuard, nowMs float64, isIgnored bool, minWindowSec float64) Decision {
	if proc == nil || proc.HasCdpFlag || isIgnored || hasActivePort {
		return Decision{Action: "skip", Reason: "already-ready-or-ignored"}
	}
	maxWindow := 12.0
	if proc.HasUpdatedFlag {
		maxWindow = 25
	}
	if minWindowSec > maxWindow {
		maxWindow = minWindowSec
	}
	if math.IsNaN(proc.ElapsedSec) || math.IsInf(proc.ElapsedSec, 0) || proc.ElapsedSec > maxWindow {
		return Decision{Action: "exempt", Reason: "uptime-exceeded", MaxWindowSec: maxWindow}
	}
	if isCooldownActive(proc.Pid, guard, nowMs) {
		return Decision{Action: "exempt", Reason: "cooldown-active", DeltaMs: nowMs - guard.LastRelaunchAtMs}
	}
	if hasActiveWal {
		return Decision{Action: "defer", Reason: "active-wal-write"}
	}
	reason := "cold-start-unflagged"
	if proc.HasUpdatedFlag {
		reason = "cold-start-post-update"
	}
	return Decision{Action: "relaunch", Reason: reason}
}

func ReadRelaunchGuard() RelaunchGuard {
	var raw map[string]any
	g := RelaunchGuard{}
	if !shared.ReadJSONFile(RelaunchGuardFile, &raw) {
		return g
	}
	g.LastRelaunchAtMs = bundle.ToNumber(raw["lastRelaunchAtMs"])
	if math.IsNaN(g.LastRelaunchAtMs) {
		g.LastRelaunchAtMs = 0
	}
	if arr, ok := raw["handledPids"].([]any); ok {
		for _, v := range arr {
			if n := bundle.ToNumber(v); n != 0 && !math.IsNaN(n) {
				g.HandledPids = append(g.HandledPids, int(n))
			}
		}
	}
	if arr, ok := raw["recentRelaunchesMs"].([]any); ok {
		for _, v := range arr {
			if n := bundle.ToNumber(v); n > 0 && !math.IsNaN(n) {
				g.RecentRelaunchesMs = append(g.RecentRelaunchesMs, n)
			}
		}
	}
	return g
}

var (
	cdpFlagRe     = regexp.MustCompile(`--remote-debugging-port(?:=|\s|$)`)
	cdpFlagReI    = regexp.MustCompile(`(?i)--remote-debugging-port(?:=|\s|$)`)
	updatedFlagRe = regexp.MustCompile(`--updated(?:\s|$)`)
	updatedFlagRI = regexp.MustCompile(`(?i)--updated(?:\s|$)`)
	psLineRe      = regexp.MustCompile(`^(\d+)\s+(\S+)\s+(.+)$`)
	macHelperRe   = regexp.MustCompile(`(?i)Helper(?:\s|\.|/)`)
	macAppRe      = regexp.MustCompile(`^(\S.*?/Antigravity(?:\s-\sInsiders)?\.app)/Contents/MacOS/(Antigravity(?:\s-\sInsiders)?)(?:\s|$)`)
	linuxBinRe    = regexp.MustCompile(`(?i)^(/\S*/antigravity(?:-insiders)?)(?:\s|$)`)
	linuxSelfRe   = regexp.MustCompile(`(?i)agytheme`)
	insidersRe    = regexp.MustCompile(`(?i)insiders`)
	tasklistRowRe = regexp.MustCompile(`^"([^"]+)","(\d+)"`)
)

const WinHostProbeScript = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$now = [DateTime]::UtcNow
$procs = Get-CimInstance Win32_Process -Filter "Name = 'Antigravity.exe' OR Name = 'Antigravity - Insiders.exe'"
$hostOut = @(); $nonHostPids = @()
foreach ($p in $procs) {
  $pidVal = [int]$p.ProcessId
  $cmd = [string]$p.CommandLine
  if ($cmd -match '--type=|--crashpad|--utility-sub-type=|--import=|sidecar_sdk|--ms-enable-electron-run-as-node') { $nonHostPids += $pidVal; continue }
  $age = if ($p.CreationDate) { [Math]::Max(0, [int][Math]::Round(($now - ([DateTime]$p.CreationDate).ToUniversalTime()).TotalSeconds)) } else { 999999 }
  $hostOut += @{ pid = $pidVal; name = [string]$p.Name; exe = [string]$p.ExecutablePath; cmd = $cmd; elapsedSec = $age }
}
@{ hosts = $hostOut; nonHostPids = $nonHostPids } | ConvertTo-Json -Compress -Depth 4`

func RunPowerShell(timeout time.Duration, script string) shared.CmdResult {
	return shared.RunCmd(timeout, "powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script)
}

func asList(raw json.RawMessage) []json.RawMessage {
	raw = json.RawMessage(strings.TrimSpace(string(raw)))
	if len(raw) == 0 || string(raw) == "null" {
		return nil
	}
	if raw[0] == '[' {
		var arr []json.RawMessage
		_ = json.Unmarshal(raw, &arr)
		return arr
	}
	return []json.RawMessage{raw}
}

func ParseWinHostProbe(stdout string) (hosts []HostProc, nonHostPids []int, ok bool) {
	var payload struct {
		Hosts       json.RawMessage `json:"hosts"`
		NonHostPids json.RawMessage `json:"nonHostPids"`
	}
	if json.Unmarshal([]byte(shared.StripUtf8Bom(strings.TrimSpace(stdout))), &payload) != nil {
		return nil, nil, false
	}
	for _, r := range asList(payload.NonHostPids) {
		var n float64
		if json.Unmarshal(r, &n) == nil && n > 0 {
			nonHostPids = append(nonHostPids, int(n))
		}
	}
	for _, r := range asList(payload.Hosts) {
		var item struct {
			Pid        any    `json:"pid"`
			Name       string `json:"name"`
			Exe        string `json:"exe"`
			Cmd        string `json:"cmd"`
			ElapsedSec any    `json:"elapsedSec"`
		}
		if json.Unmarshal(r, &item) != nil {
			continue
		}
		ch := "stable"
		nameOrExe := item.Name
		if nameOrExe == "" {
			nameOrExe = item.Exe
		}
		if insidersRe.MatchString(nameOrExe) {
			ch = "insiders"
		}
		el := bundle.ToNumber(item.ElapsedSec)
		if item.ElapsedSec == nil || math.IsNaN(el) {
			el = math.Inf(1)
		}
		hosts = append(hosts, HostProc{
			Pid:            int(bundle.ToNumber(item.Pid)),
			Channel:        ch,
			ElapsedSec:     el,
			ExePath:        item.Exe,
			Cmd:            item.Cmd,
			HasCdpFlag:     cdpFlagReI.MatchString(item.Cmd),
			HasUpdatedFlag: updatedFlagRI.MatchString(item.Cmd),
		})
	}
	return hosts, nonHostPids, true
}

func ParsePosixHostProcs(goos, stdout string, allowStable, allowInsiders bool) []HostProc {
	var found []HostProc
	for _, line := range strings.Split(stdout, "\n") {
		m := psLineRe.FindStringSubmatch(strings.TrimSpace(line))
		if m == nil {
			continue
		}
		pid, _ := strconv.Atoi(m[1])
		cmd := m[3]
		if pid == 0 || shared.NonHostCmdRe.MatchString(cmd) {
			continue
		}
		var hp HostProc
		if goos == "darwin" {
			if macHelperRe.MatchString(cmd) {
				continue
			}
			am := macAppRe.FindStringSubmatch(cmd)
			if am == nil {
				continue
			}
			hp.AppPath = am[1]
			hp.ExePath = am[1] + "/Contents/MacOS/" + am[2]
			hp.Channel = "stable"
			if insidersRe.MatchString(am[2]) {
				hp.Channel = "insiders"
			}
		} else {
			if linuxSelfRe.MatchString(cmd) {
				continue
			}
			bm := linuxBinRe.FindStringSubmatch(cmd)
			if bm == nil {
				continue
			}
			hp.ExePath = bm[1]
			hp.Channel = "stable"
			if insidersRe.MatchString(bm[1]) {
				hp.Channel = "insiders"
			}
		}
		if (hp.Channel == "stable" && !allowStable) || (hp.Channel == "insiders" && !allowInsiders) {
			continue
		}
		hp.Pid = pid
		hp.ElapsedSec = shared.ParsePosixEtimeSeconds(m[2])
		hp.Cmd = cmd
		hp.HasCdpFlag = cdpFlagRe.MatchString(cmd)
		hp.HasUpdatedFlag = updatedFlagRe.MatchString(cmd)
		found = append(found, hp)
	}
	return found
}

func HasActiveConversationWalWrite(conversationsDir string, window time.Duration) bool {
	if conversationsDir == "" {
		return false
	}
	entries, err := os.ReadDir(conversationsDir)
	if err != nil {
		return false
	}
	now := time.Now()
	for _, e := range entries {
		if !strings.HasSuffix(e.Name(), ".db-wal") {
			continue
		}
		fi, err := e.Info()
		if err == nil && fi.Size() > 4096 && now.Sub(fi.ModTime()) < window {
			return true
		}
	}
	return false
}

type cachedHost struct {
	proc       HostProc
	observedAt time.Time
}

type RelaunchController struct {
	mu             sync.Mutex
	ignored        map[int]bool
	exemptByChan   map[string]int
	knownNonHost   map[int]bool
	knownHosts     map[int]cachedHost
	relaunching    bool
	pendingCleared bool
	SelfExecutable string
	// Quitting Antigravity terminates its sidecar, so sidecar relaunches must run in a detached helper.
	Spawn                 func(proc HostProc) error
	Probe                 func(channelMode string, eps []bundle.Endpoint) []HostProc
	PendingFile           string
	MinColdStartWindowSec float64
}

// Post-install activation and cold-start WAL deferral wait for conversation idle before relaunching.
type PendingActivation struct {
	CreatedAtMs float64 `json:"createdAtMs"`
	Reason      string  `json:"reason,omitempty"`
	Pid         int     `json:"pid,omitempty"`
}

const (
	PendingActivationTTL = 6 * time.Hour
	PendingIdleWindow    = 30 * time.Second
	pendingMinAge        = 20 * time.Second
)

func WritePendingActivation(path, reason string) error {
	return WritePendingActivationForPid(path, reason, 0)
}

func WritePendingActivationForPid(path, reason string, pid int) error {
	pa := PendingActivation{CreatedAtMs: float64(time.Now().UnixMilli()), Reason: reason, Pid: pid}
	data, err := json.MarshalIndent(pa, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	return os.WriteFile(path, append(data, '\n'), 0o600)
}

func ReadPendingActivation(path string, now time.Time) (PendingActivation, bool) {
	var pa PendingActivation
	if path == "" || !shared.ReadJSONFile(path, &pa) {
		return pa, false
	}
	if pa.CreatedAtMs <= 0 || now.Sub(time.UnixMilli(int64(pa.CreatedAtMs))) > PendingActivationTTL {
		_ = os.Remove(path)
		return pa, false
	}
	return pa, true
}

func (r *RelaunchController) ClearPending() {
	if r.PendingFile == "" {
		return
	}
	r.mu.Lock()
	cleared := r.pendingCleared
	r.mu.Unlock()
	if cleared {
		return
	}
	if shared.FileExists(r.PendingFile) {
		_ = os.Remove(r.PendingFile)
	}
	r.mu.Lock()
	r.pendingCleared = true
	r.mu.Unlock()
}

func (r *RelaunchController) HasPending() bool {
	_, ok := ReadPendingActivation(r.PendingFile, time.Now())
	return ok
}

func (r *RelaunchController) listProcs(channelMode string, eps []bundle.Endpoint, includeExempt bool) []HostProc {
	if r.Probe != nil {
		return r.Probe(channelMode, eps)
	}
	return r.probe(channelMode, eps, includeExempt)
}

func RelaunchHost(proc HostProc) error {
	StopHostProcess(proc.Pid)
	if runtime.GOOS == "darwin" && proc.AppPath != "" {
		if res := shared.RunCmd(5*time.Second, "/usr/bin/open", "-a", proc.AppPath, "--args", "--remote-debugging-port=0"); res.Status != 0 {
			return fmt.Errorf("open -a %s exited with %d", proc.AppPath, res.Status)
		}
		return nil
	}
	if proc.ExePath == "" {
		return fmt.Errorf("no executable path for PID %d", proc.Pid)
	}
	_, err := shared.SpawnDetached(proc.ExePath, "--remote-debugging-port=0")
	return err
}

func NewRelaunchController() *RelaunchController {
	return &RelaunchController{
		ignored:      map[int]bool{},
		exemptByChan: map[string]int{},
		knownNonHost: map[int]bool{},
		knownHosts:   map[int]cachedHost{},
	}
}

func (r *RelaunchController) prune() {
	for pid := range r.ignored {
		if !shared.IsPidAlive(pid) {
			delete(r.ignored, pid)
		}
	}
	for ch, pid := range r.exemptByChan {
		if !shared.IsPidAlive(pid) {
			delete(r.exemptByChan, ch)
		}
	}
	for pid := range r.knownNonHost {
		if !shared.IsPidAlive(pid) {
			delete(r.knownNonHost, pid)
		}
	}
	for pid := range r.knownHosts {
		if !shared.IsPidAlive(pid) {
			delete(r.knownHosts, pid)
		}
	}
}

func findEndpoint(eps []bundle.Endpoint, ch string) *bundle.Endpoint {
	for i := range eps {
		if eps[i].Channel == ch {
			return &eps[i]
		}
	}
	return nil
}

func (r *RelaunchController) probe(channelMode string, eps []bundle.Endpoint, includeExempt bool) []HostProc {
	if r.ignored == nil {
		r.ignored = map[int]bool{}
	}
	if r.exemptByChan == nil {
		r.exemptByChan = map[string]int{}
	}
	if r.knownNonHost == nil {
		r.knownNonHost = map[int]bool{}
	}
	if r.knownHosts == nil {
		r.knownHosts = map[int]cachedHost{}
	}
	allowStable := channelMode != "insiders"
	allowInsiders := channelMode != "stable"
	switch runtime.GOOS {
	case "darwin", "linux":
		stableEp := findEndpoint(eps, "stable")
		insEp := findEndpoint(eps, "insiders")
		sPid, iPid := r.exemptByChan["stable"], r.exemptByChan["insiders"]
		needStable := allowStable && !(stableEp != nil && shared.ReadPortFromFile(stableEp.PortFile) > 0) && (includeExempt || !(sPid != 0 && shared.IsPidAlive(sPid)))
		needInsiders := allowInsiders && insEp != nil && insEp.ChannelInstalled && shared.ReadPortFromFile(insEp.PortFile) == 0 && (includeExempt || !(iPid != 0 && shared.IsPidAlive(iPid)))
		if !needStable && !needInsiders {
			return nil
		}
		res := shared.RunCmd(2500*time.Millisecond, "ps", "-axo", "pid=,etime=,command=")
		if res.Status != 0 || res.Stdout == "" {
			return nil
		}
		return ParsePosixHostProcs(runtime.GOOS, res.Stdout, needStable, needInsiders)
	case "windows":
		type spec struct{ ch, img string }
		var specs []spec
		stableEp := findEndpoint(eps, "stable")
		insEp := findEndpoint(eps, "insiders")
		sPid, iPid := r.exemptByChan["stable"], r.exemptByChan["insiders"]
		if allowStable && !(stableEp != nil && shared.ReadPortFromFile(stableEp.PortFile) > 0) && (includeExempt || !(sPid != 0 && shared.IsPidAlive(sPid))) {
			specs = append(specs, spec{"stable", "Antigravity.exe"})
		}
		if allowInsiders && insEp != nil && insEp.ChannelInstalled && shared.ReadPortFromFile(insEp.PortFile) == 0 && (includeExempt || !(iPid != 0 && shared.IsPidAlive(iPid))) {
			specs = append(specs, spec{"insiders", "Antigravity - Insiders.exe"})
		}
		if len(specs) == 0 {
			return nil
		}
		now := time.Now()
		unknownCount := 0
		var cachedOut []HostProc
		seenCached := map[int]bool{}
		inspectPid := func(p int) {
			if p <= 0 || r.knownNonHost[p] {
				return
			}
			if !includeExempt && r.ignored[p] {
				return
			}
			if ch, ok := r.knownHosts[p]; ok {
				if !seenCached[p] && ((ch.proc.Channel == "stable" && allowStable) || (ch.proc.Channel == "insiders" && allowInsiders)) {
					seenCached[p] = true
					cp := ch.proc
					if !math.IsInf(cp.ElapsedSec, 0) && !math.IsNaN(cp.ElapsedSec) {
						cp.ElapsedSec += now.Sub(ch.observedAt).Seconds()
					}
					cachedOut = append(cachedOut, cp)
				}
				return
			}
			unknownCount++
		}
		imgNames := make([]string, len(specs))
		for i, s := range specs {
			imgNames[i] = s.img
		}
		if pids, ok := shared.FindWindowsPidsByImageNames(imgNames); ok {
			for _, p := range pids {
				inspectPid(p)
			}
		} else {
			for _, s := range specs {
				tl := shared.RunCmd(2500*time.Millisecond, "tasklist", "/FI", "IMAGENAME eq "+s.img, "/FO", "CSV", "/NH")
				if tl.Status != 0 {
					continue
				}
				for _, row := range strings.Split(tl.Stdout, "\n") {
					cm := tasklistRowRe.FindStringSubmatch(strings.TrimSpace(row))
					if cm != nil && strings.EqualFold(cm[1], s.img) {
						p, _ := strconv.Atoi(cm[2])
						inspectPid(p)
					}
				}
			}
		}
		if unknownCount == 0 {
			return cachedOut
		}
		cim := RunPowerShell(5*time.Second, WinHostProbeScript)
		if cim.Status != 0 || strings.TrimSpace(cim.Stdout) == "" {
			return cachedOut
		}
		hosts, nonHost, ok := ParseWinHostProbe(cim.Stdout)
		if !ok {
			return cachedOut
		}
		observed := time.Now()
		for _, p := range nonHost {
			r.knownNonHost[p] = true
			delete(r.knownHosts, p)
		}
		var out []HostProc
		for _, h := range hosts {
			if h.HasCdpFlag && h.Pid > 0 {
				r.knownNonHost[h.Pid] = true
				delete(r.knownHosts, h.Pid)
			} else if h.Pid > 0 && h.ExePath != "" {
				r.knownHosts[h.Pid] = cachedHost{proc: h, observedAt: observed}
			}
			if h.Pid > 0 && h.ExePath != "" && ((h.Channel == "stable" && allowStable) || (h.Channel == "insiders" && allowInsiders)) {
				out = append(out, h)
			}
		}
		return out
	}
	return nil
}

func StopHostProcess(pid int) {
	if runtime.GOOS == "windows" {
		ps := fmt.Sprintf("$gp = Get-Process -Id %d -ErrorAction SilentlyContinue; if ($gp) { [void]$gp.CloseMainWindow(); if (-not $gp.WaitForExit(1800)) { Stop-Process -Id %d -Force -ErrorAction SilentlyContinue } }", pid, pid)
		RunPowerShell(4500*time.Millisecond, ps)
	} else {
		_ = shared.TerminatePid(pid)
	}
	for i := 0; i < 55 && shared.IsPidAlive(pid); i++ {
		shared.SleepMs(80)
	}
	if shared.IsPidAlive(pid) && runtime.GOOS != "windows" {
		_ = shared.KillPid(pid)
		for i := 0; i < 15 && shared.IsPidAlive(pid); i++ {
			shared.SleepMs(60)
		}
	}
	shared.SleepMs(180)
}

func (r *RelaunchController) MaybeAutoRelaunch(cfg bundle.ActiveConfig, safeMode, runOnce bool) bool {
	if safeMode || runOnce || !cfg.Enabled {
		return false
	}
	if v, ok := cfg.Modules["cdpAutoRelaunch"]; ok && v == false {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.relaunching {
		return false
	}
	r.prune()
	procs := r.listProcs(cfg.Channel, cfg.Endpoints, false)
	var guard RelaunchGuard
	guardLoaded := false
	now := time.Now()
	for i := range procs {
		proc := procs[i]
		if proc.HasCdpFlag || r.ignored[proc.Pid] {
			continue
		}
		ep := findEndpoint(cfg.Endpoints, proc.Channel)
		if ep == nil && len(cfg.Endpoints) > 0 {
			ep = &cfg.Endpoints[0]
		}
		hasPort := ep != nil && shared.ReadPortFromFile(ep.PortFile) > 0
		if hasPort {
			continue
		}
		convDir := ""
		if ep != nil {
			convDir = ep.ConversationsDir
		}
		if !guardLoaded {
			guard = ReadRelaunchGuard()
			guardLoaded = true
		}

		if pa, ok := ReadPendingActivation(r.PendingFile, now); ok {
			if pa.Pid != 0 && pa.Pid != proc.Pid {
				_ = os.Remove(r.PendingFile)
			} else {
				minAge := pendingMinAge
				if pa.Reason == "cold-start-active-wal" {
					minAge = 0
				}
				if now.Sub(time.UnixMilli(int64(pa.CreatedAtMs))) < minAge || HasActiveConversationWalWrite(convDir, PendingIdleWindow) {
					continue
				}
				if isCooldownActive(proc.Pid, guard, float64(now.UnixMilli())) {
					_ = os.Remove(r.PendingFile)
					r.ignored[proc.Pid] = true
					r.exemptByChan[proc.Channel] = proc.Pid
					continue
				}
				_ = os.Remove(r.PendingFile)
				reason := pa.Reason
				if reason == "" {
					reason = "post-install-activation"
				}
				if r.relaunchProc(proc, reason, guard, now) == nil {
					return true
				}
				continue
			}
		}

		hasWal := HasActiveConversationWalWrite(convDir, 15*time.Second)
		d := evaluateColdStart(&proc, hasPort, hasWal, guard, float64(now.UnixMilli()), false, r.MinColdStartWindowSec)
		if d.Action == "skip" {
			continue
		}
		if d.Action == "defer" {
			if r.PendingFile != "" {
				if err := WritePendingActivationForPid(r.PendingFile, "cold-start-active-wal", proc.Pid); err == nil {
					r.pendingCleared = false
					fmt.Printf("[Daemon] Deferred cold-start auto-relaunch for PID %d: active conversation WAL write within 15s; will retry once idle.\n", proc.Pid)
					continue
				}
			}
			r.ignored[proc.Pid] = true
			r.exemptByChan[proc.Channel] = proc.Pid
			fmt.Printf("[Daemon] Skipped cold-start auto-relaunch for PID %d: active conversation WAL write within 15s.\n", proc.Pid)
			continue
		}
		if d.Action == "exempt" {
			r.ignored[proc.Pid] = true
			r.exemptByChan[proc.Channel] = proc.Pid
			switch d.Reason {
			case "uptime-exceeded":
				hint := "agytheme"
				if r.SelfExecutable != "" {
					hint = r.SelfExecutable
				}
				fmt.Printf("[Daemon] Detected running Antigravity (%s, PID %d, uptime %ss) without --remote-debugging-port; skipping auto-relaunch to protect active session. Run `%s relaunch` when idle.\n",
					proc.Channel, proc.Pid, shared.FormatJSNumber(proc.ElapsedSec), hint)
			case "cooldown-active":
				fmt.Printf("[Daemon] Skipped cold-start auto-relaunch for PID %d: %d relaunches in the last %ds.\n", proc.Pid, MaxRelaunchesPerWindow, int(RelaunchWindowMs/1000))
			}
			continue
		}
		if r.relaunchProc(proc, d.Reason, guard, now) == nil {
			return true
		}
	}
	return false
}

func (r *RelaunchController) RelaunchNow(cfg bundle.ActiveConfig, force bool) (bool, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if r.relaunching {
		return false, fmt.Errorf("正在重启 Antigravity，请稍候")
	}
	r.prune()
	procs := r.listProcs(cfg.Channel, cfg.Endpoints, true)
	if len(procs) == 0 {
		return false, fmt.Errorf("未检测到运行中的 Antigravity 进程")
	}
	var target *HostProc
	var targetEp *bundle.Endpoint
	for i := range procs {
		p := &procs[i]
		ep := findEndpoint(cfg.Endpoints, p.Channel)
		if ep == nil && len(cfg.Endpoints) > 0 {
			ep = &cfg.Endpoints[0]
		}
		hasPort := ep != nil && shared.ReadPortFromFile(ep.PortFile) > 0
		if !hasPort && !p.HasCdpFlag {
			target = p
			targetEp = ep
			break
		}
	}
	if target == nil {
		return false, fmt.Errorf("Antigravity 调试端口已就绪，请稍候自动重连")
	}
	if !force && targetEp != nil && HasActiveConversationWalWrite(targetEp.ConversationsDir, 15*time.Second) {
		return true, fmt.Errorf("检测到有对话正在运行，再次点击可强制重启")
	}
	if r.PendingFile != "" && shared.FileExists(r.PendingFile) {
		_ = os.Remove(r.PendingFile)
	}
	r.pendingCleared = true
	guard := ReadRelaunchGuard()
	if err := r.relaunchProc(*target, "manual-pane-relaunch", guard, time.Now()); err != nil {
		return false, fmt.Errorf("重启 Antigravity 失败：%v", err)
	}
	return false, nil
}

func (r *RelaunchController) relaunchProc(proc HostProc, reason string, guard RelaunchGuard, now time.Time) error {
	r.relaunching = true
	defer func() { r.relaunching = false }()
	r.ignored[proc.Pid] = true
	nowMs := float64(now.UnixMilli())
	handled := guard.HandledPids
	if len(handled) > 15 {
		handled = handled[len(handled)-15:]
	}
	next := RelaunchGuard{
		LastRelaunchAtMs: nowMs,
		LastChannel:      proc.Channel,
		LastOldPid:       proc.Pid,
		Reason:           reason,
	}
	seen := map[int]bool{}
	for _, p := range append(append([]int{}, handled...), proc.Pid) {
		if !seen[p] {
			seen[p] = true
			next.HandledPids = append(next.HandledPids, p)
		}
	}
	for _, t := range guard.RecentRelaunchesMs {
		if nowMs-t < RelaunchWindowMs {
			next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, t)
		}
	}
	next.RecentRelaunchesMs = append(next.RecentRelaunchesMs, nowMs)
	if data, err := json.MarshalIndent(next, "", "  "); err == nil {
		_ = os.MkdirAll(filepath.Dir(RelaunchGuardFile), 0o700)
		_ = os.WriteFile(RelaunchGuardFile, append(data, '\n'), 0o600)
	}
	var err error
	if r.Spawn != nil {
		err = r.Spawn(proc)
	} else {
		err = RelaunchHost(proc)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "[Daemon] Auto-relaunch error for PID %d (%s): %v\n", proc.Pid, reason, err)
		return err
	}
	fmt.Printf("[Daemon] Auto-relaunched Antigravity (%s, old PID %d, age %ss, %s) with --remote-debugging-port=0.\n",
		proc.Channel, proc.Pid, shared.FormatJSNumber(proc.ElapsedSec), reason)
	return nil
}
