package tokens

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"hash/fnv"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"
)

const (
	antigravityScannerVersion uint32 = 1
	antigravityDefaultModel          = "antigravity-unknown"
)

type Totals struct {
	InputTokens           uint64 `json:"inputTokens"`
	CachedInputTokens     uint64 `json:"cachedInputTokens"`
	OutputTokens          uint64 `json:"outputTokens"`
	ReasoningOutputTokens uint64 `json:"reasoningOutputTokens"`
	TotalTokens           uint64 `json:"totalTokens"`
}

func satAdd(a, b uint64) uint64 {
	if a > math.MaxUint64-b {
		return math.MaxUint64
	}
	return a + b
}

func (t *Totals) add(other Totals) {
	t.InputTokens = satAdd(t.InputTokens, other.InputTokens)
	t.CachedInputTokens = satAdd(t.CachedInputTokens, other.CachedInputTokens)
	t.OutputTokens = satAdd(t.OutputTokens, other.OutputTokens)
	t.ReasoningOutputTokens = satAdd(t.ReasoningOutputTokens, other.ReasoningOutputTokens)
	t.TotalTokens = satAdd(t.TotalTokens, other.TotalTokens)
}

type scannedEvent struct {
	Key          string
	OccurredAtMs int64
	Model        string
	Usage        Totals
	EventCount   uint64
}

type discoveredDB struct {
	Key         string
	Path        string
	Fingerprint string
}

type itemReadResult struct {
	Events     []scannedEvent
	Checkpoint *string
	Appended   bool
}

func opaqueHash(input string) string {
	sum := sha256.Sum256([]byte(input))
	return hex.EncodeToString(sum[:8])
}

func defaultAntigravityRoots() []string {
	home, err := os.UserHomeDir()
	if err != nil || strings.TrimSpace(home) == "" {
		return nil
	}
	base := filepath.Join(home, ".gemini")
	roots := make([]string, 0, 4)
	for _, name := range []string{"antigravity", "antigravity-insiders", "antigravity-cli", "antigravity-ide"} {
		roots = append(roots, filepath.Join(base, name, "conversations"))
	}
	return roots
}

func hasNonDirAncestor(path string) bool {
	cur := filepath.Clean(path)
	for {
		parent := filepath.Dir(cur)
		if parent == "" || parent == cur {
			return false
		}
		if fi, err := os.Stat(parent); err == nil {
			return !fi.IsDir()
		}
		cur = parent
	}
}

func discoverAntigravityDBs(roots []string) ([]discoveredDB, error) {
	type activeRoot struct {
		path string
		info os.FileInfo
	}
	var uniqueRoots []activeRoot
	for _, root := range roots {
		trimmed := strings.TrimSpace(root)
		if trimmed == "" {
			continue
		}
		cleanRoot := filepath.Clean(trimmed)
		fi, err := os.Stat(cleanRoot)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) || hasNonDirAncestor(cleanRoot) {
				continue
			}
			return nil, fmt.Errorf("failed to inspect conversation dir: %w", err)
		}
		if !fi.IsDir() {
			continue
		}
		dupRoot := false
		for _, prev := range uniqueRoots {
			if os.SameFile(prev.info, fi) {
				dupRoot = true
				break
			}
		}
		if !dupRoot {
			uniqueRoots = append(uniqueRoots, activeRoot{path: cleanRoot, info: fi})
		}
	}

	type candidate struct {
		path    string
		info    os.FileInfo
		rootIdx int
	}
	var found []candidate
	seenPath := map[string]bool{}

	for rootIdx, r := range uniqueRoots {
		entries, err := os.ReadDir(r.path)
		if err != nil {
			return nil, fmt.Errorf("failed to read conversation dir: %w", err)
		}
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			name := entry.Name()
			if !strings.HasSuffix(name, ".db") || strings.Contains(name, "-wal") || strings.Contains(name, "-shm") {
				continue
			}
			full := filepath.Clean(filepath.Join(r.path, name))
			if seenPath[full] {
				continue
			}
			info, statErr := os.Stat(full)
			if statErr != nil || !info.Mode().IsRegular() {
				continue
			}
			// Skip per-file SameFile within a single non-symlink root to avoid O(N^2) CreateFile calls on Windows.
			isSymlink := entry.Type()&os.ModeSymlink != 0
			dup := false
			if len(uniqueRoots) > 1 || isSymlink {
				for _, prev := range found {
					if (prev.rootIdx != rootIdx || isSymlink) && os.SameFile(prev.info, info) {
						dup = true
						break
					}
				}
			}
			if dup {
				continue
			}
			seenPath[full] = true
			found = append(found, candidate{path: full, info: info, rootIdx: rootIdx})
		}
	}

	sort.Slice(found, func(i, j int) bool { return found[i].path < found[j].path })
	out := make([]discoveredDB, 0, len(found))
	for _, c := range found {
		out = append(out, discoveredDB{
			Key:         "antigravity-db-" + opaqueHash(c.path),
			Path:        c.path,
			Fingerprint: dbFingerprint(c.path, c.info),
		})
	}
	return out, nil
}

func readFileHeaderPrefix(path string, buf []byte) int {
	f, err := os.Open(path)
	if err != nil {
		return 0
	}
	defer f.Close()
	n, err := io.ReadFull(f, buf)
	if err != nil && !errors.Is(err, io.EOF) && !errors.Is(err, io.ErrUnexpectedEOF) {
		return 0
	}
	return n
}

func walHeaderDigest(path string) (uint64, bool) {
	var walHdr [32]byte
	var shmHdr [48]byte
	nWal := readFileHeaderPrefix(path+"-wal", walHdr[:])
	nShm := readFileHeaderPrefix(path+"-shm", shmHdr[:])
	if nWal == 0 && nShm == 0 {
		return 0, false
	}
	h := fnv.New64a()
	if nWal > 0 {
		_, _ = h.Write(walHdr[:nWal])
	}
	_, _ = h.Write([]byte{0xff})
	if nShm > 0 {
		_, _ = h.Write(shmHdr[:nShm])
	}
	return h.Sum64(), true
}

// Include non-empty companion -wal metadata plus WAL/SHM commit headers so active WAL writes
// (including sub-millisecond commits and wrapped pre-allocated WAL frames) invalidate fingerprints
// immediately while ignoring empty 0-byte orphan -wal files.
func dbFingerprint(path string, mainInfo os.FileInfo) string {
	var b strings.Builder
	fmt.Fprintf(&b, "db:%d:%d", mainInfo.Size(), mainInfo.ModTime().UnixNano())
	if walInfo, err := os.Stat(path + "-wal"); err == nil && walInfo.Mode().IsRegular() && walInfo.Size() > 0 {
		fmt.Fprintf(&b, "|wal:%d:%d", walInfo.Size(), walInfo.ModTime().UnixNano())
		if sig, ok := walHeaderDigest(path); ok {
			fmt.Fprintf(&b, ":%x", sig)
		}
	}
	return b.String()
}

func readVarint(data []byte, index *int) (uint64, bool) {
	value, shift := uint64(0), uint(0)
	for *index < len(data) && shift < 64 {
		b := data[*index]
		*index++
		if shift == 63 && b > 1 {
			return 0, false
		}
		value |= uint64(b&0x7f) << shift
		if b&0x80 == 0 {
			return value, true
		}
		shift += 7
	}
	return 0, false
}

func visitProto(data []byte, fn func(number uint32, wire byte, varint uint64, raw []byte) bool) {
	index := 0
	for index < len(data) {
		key, ok := readVarint(data, &index)
		if !ok {
			return
		}
		fieldNum := key >> 3
		if fieldNum == 0 || fieldNum > (1<<29)-1 {
			return
		}
		number := uint32(fieldNum)
		wire := byte(key & 0x07)
		switch wire {
		case 0:
			value, ok := readVarint(data, &index)
			if !ok {
				return
			}
			if !fn(number, 0, value, nil) {
				return
			}
		case 1:
			if len(data)-index < 8 {
				return
			}
			index += 8
		case 2:
			length, ok := readVarint(data, &index)
			if !ok || length > uint64(len(data)-index) {
				return
			}
			raw := data[index : index+int(length)]
			index += int(length)
			if !fn(number, 2, 0, raw) {
				return
			}
		case 5:
			if len(data)-index < 4 {
				return
			}
			index += 4
		default:
			return
		}
	}
}

func protoBytesToString(data []byte) (string, bool) {
	if !utf8.Valid(data) {
		return "", false
	}
	text := strings.TrimSpace(string(data))
	return text, text != ""
}

type parsedGeneration struct {
	model       string
	responseID  *string
	stepID      *string
	stepIndices []int64
	usage       Totals
}

func parseGenMetadata(blob []byte) (parsedGeneration, bool) {
	var chat, stepRaw []byte
	var stepIndices []int64
	hasChat, hasStep := false, false
	visitProto(blob, func(number uint32, wire byte, v uint64, raw []byte) bool {
		switch {
		case wire == 2 && number == 1 && !hasChat:
			chat, hasChat = raw, true
		case wire == 2 && number == 4 && !hasStep:
			stepRaw, hasStep = raw, true
		case wire == 0 && number == 3 && v <= math.MaxInt64:
			stepIndices = append(stepIndices, int64(v))
		case wire == 2 && number == 3:
			idx := 0
			for idx < len(raw) {
				sv, ok := readVarint(raw, &idx)
				if !ok {
					break
				}
				if sv <= math.MaxInt64 {
					stepIndices = append(stepIndices, int64(sv))
				}
			}
		}
		return true
	})
	if !hasChat {
		chat = blob
		stepRaw, hasStep = nil, false
		stepIndices = nil
	}

	var usageBytes, model21, model19 []byte
	hasUsage, hasModel21, hasModel19 := false, false, false
	visitProto(chat, func(number uint32, wire byte, _ uint64, raw []byte) bool {
		if wire == 2 {
			switch number {
			case 4:
				if !hasUsage {
					usageBytes, hasUsage = raw, true
				}
			case 21:
				if !hasModel21 {
					model21, hasModel21 = raw, true
				}
			case 19:
				if !hasModel19 {
					model19, hasModel19 = raw, true
				}
			}
		}
		return !(hasUsage && hasModel21 && hasModel19)
	})
	if !hasUsage {
		return parsedGeneration{}, false
	}

	var system, newInput, totalOut, cacheRead, text, thinking uint64
	var has1, has2, has3, has5, has9, has10, hasResp bool
	var respRaw []byte
	visitProto(usageBytes, func(number uint32, wire byte, v uint64, raw []byte) bool {
		if wire == 0 {
			switch number {
			case 1:
				if !has1 {
					system, has1 = v, true
				}
			case 2:
				if !has2 {
					newInput, has2 = v, true
				}
			case 3:
				if !has3 {
					totalOut, has3 = v, true
				}
			case 5:
				if !has5 {
					cacheRead, has5 = v, true
				}
			case 9:
				if !has9 {
					text, has9 = v, true
				}
			case 10:
				if !has10 {
					thinking, has10 = v, true
				}
			}
		} else if wire == 2 && number == 11 && !hasResp {
			respRaw, hasResp = raw, true
		}
		return true
	})
	if !has3 || totalOut != satAdd(text, thinking) {
		return parsedGeneration{}, false
	}
	uncached := satAdd(system, newInput)
	input := satAdd(uncached, cacheRead)
	output := satAdd(text, thinking)
	total := satAdd(input, output)
	if total == 0 {
		return parsedGeneration{}, false
	}

	model := antigravityDefaultModel
	if hasModel21 {
		if m, ok := protoBytesToString(model21); ok {
			model = m
		}
	}
	if model == antigravityDefaultModel && hasModel19 {
		if m, ok := protoBytesToString(model19); ok {
			model = m
		}
	}

	g := parsedGeneration{
		model:       model,
		stepIndices: stepIndices,
		usage: Totals{
			InputTokens:           input,
			CachedInputTokens:     cacheRead,
			OutputTokens:          output,
			ReasoningOutputTokens: thinking,
			TotalTokens:           total,
		},
	}
	if hasResp {
		if id, ok := protoBytesToString(respRaw); ok {
			g.responseID = &id
		}
	}
	if hasStep {
		if id, ok := protoBytesToString(stepRaw); ok {
			g.stepID = &id
		}
	}
	return g, true
}

func protoTimestampMs(data []byte) (int64, bool) {
	var seconds, nanos uint64
	hasSec, hasNano := false, false
	visitProto(data, func(number uint32, wire byte, v uint64, _ []byte) bool {
		if wire == 0 {
			if number == 1 && !hasSec {
				seconds, hasSec = v, true
			} else if number == 2 && !hasNano {
				nanos, hasNano = v, true
			}
		}
		return !(hasSec && hasNano)
	})
	if !hasSec || seconds < 1_000_000_000 || seconds >= 2_200_000_000 || nanos >= 1_000_000_000 {
		return 0, false
	}
	return int64(seconds)*1000 + int64(nanos)/1_000_000, true
}

func trajectoryCreatedMs(conn *sql.DB) (int64, bool) {
	var blob []byte
	if conn.QueryRow("SELECT data FROM trajectory_metadata_blob WHERE data IS NOT NULL LIMIT 1").Scan(&blob) != nil {
		return 0, false
	}
	var message []byte
	found := false
	visitProto(blob, func(number uint32, wire byte, _ uint64, raw []byte) bool {
		if wire == 2 && number == 2 {
			message, found = raw, true
			return false
		}
		return true
	})
	if !found {
		return 0, false
	}
	return protoTimestampMs(message)
}

type stepTimeIndex struct {
	hasTable   bool
	hasExact   bool
	latestMs   int64
	byResponse map[string]int64
	byGenIdx   map[int64]int64
	byStepIdx  map[int64]int64
	byGroup    map[string]int64
}

func recordEarlierStr(m map[string]int64, key string, ms int64) {
	if existing, ok := m[key]; !ok || ms < existing {
		m[key] = ms
	}
}

func recordEarlierInt(m map[int64]int64, key int64, ms int64) {
	if existing, ok := m[key]; !ok || ms < existing {
		m[key] = ms
	}
}

func scanStepRows(
	rows *sql.Rows,
	hasStepIdxCol bool,
	out *stepTimeIndex,
	neededResp map[string]struct{},
	neededGenIdx map[int64]struct{},
	neededStepIdx map[int64]struct{},
	neededGroup map[string]struct{},
) error {
	defer rows.Close()
	for rows.Next() {
		var stepIdx int64
		var blob []byte
		if hasStepIdxCol {
			if err := rows.Scan(&stepIdx, &blob); err != nil {
				return err
			}
		} else {
			if err := rows.Scan(&blob); err != nil {
				return err
			}
		}
		var tsRaw, groupRaw, f35Raw, f9RespRaw []byte
		var genIdx int64
		hasTS, hasGroup, hasF35, hasF9Resp, hasGenIdx := false, false, false, false, false
		visitProto(blob, func(number uint32, wire byte, _ uint64, raw []byte) bool {
			if wire != 2 {
				return true
			}
			switch number {
			case 1:
				if !hasTS {
					tsRaw, hasTS = raw, true
				}
			case 9:
				if !hasF9Resp {
					exact11 := false
					visitProto(raw, func(un uint32, uw byte, _ uint64, uraw []byte) bool {
						if uw != 2 {
							return true
						}
						if un == 11 {
							f9RespRaw, hasF9Resp, exact11 = uraw, true, true
							return false
						}
						if (un == 7 || un == 12) && !hasF9Resp {
							f9RespRaw, hasF9Resp = uraw, true
						}
						return !exact11
					})
				}
			case 12:
				if !hasGroup {
					groupRaw, hasGroup = raw, true
				}
			case 20:
				if !hasGenIdx {
					visitProto(raw, func(mn uint32, mw byte, mv uint64, _ []byte) bool {
						if mw == 0 && mn == 3 && mv <= math.MaxInt64 {
							genIdx, hasGenIdx = int64(mv), true
							return false
						}
						return true
					})
				}
			case 35:
				if !hasF35 {
					f35Raw, hasF35 = raw, true
				}
			}
			return true
		})
		if hasF9Resp || hasGenIdx {
			out.hasExact = true
		}
		if !hasTS {
			continue
		}
		ms, ok := protoTimestampMs(tsRaw)
		if !ok {
			continue
		}
		if ms > out.latestMs {
			out.latestMs = ms
		}
		if hasStepIdxCol {
			if _, want := neededStepIdx[stepIdx]; want {
				recordEarlierInt(out.byStepIdx, stepIdx, ms)
			}
		}
		if hasF9Resp {
			if id, ok := protoBytesToString(f9RespRaw); ok {
				if _, want := neededResp[id]; want {
					recordEarlierStr(out.byResponse, id, ms)
				}
			}
		}
		if hasF35 {
			if id, ok := protoBytesToString(f35Raw); ok {
				if _, want := neededResp[id]; want {
					recordEarlierStr(out.byResponse, id, ms)
				}
			}
		}
		if hasGenIdx {
			if _, want := neededGenIdx[genIdx]; want {
				recordEarlierInt(out.byGenIdx, genIdx, ms)
			}
		}
		if hasGroup {
			if id, ok := protoBytesToString(groupRaw); ok {
				if _, want := neededGroup[id]; want {
					recordEarlierStr(out.byGroup, id, ms)
				}
			}
		}
	}
	return rows.Err()
}

type parsedGenRow struct {
	idx int64
	gen parsedGeneration
}

func allRowsExactlyMatched(rows []parsedGenRow, steps stepTimeIndex) bool {
	for _, r := range rows {
		if r.gen.responseID != nil {
			if _, ok := steps.byResponse[*r.gen.responseID]; ok {
				continue
			}
		}
		if _, ok := steps.byGenIdx[r.idx]; ok {
			continue
		}
		matchedStep := false
		for _, sidx := range r.gen.stepIndices {
			if _, ok := steps.byStepIdx[sidx]; ok {
				matchedStep = true
				break
			}
		}
		if !matchedStep {
			return false
		}
	}
	return true
}

// Wire mapping on steps.metadata: field 1 timestamp, 9/35 response_id, 20.3 gen_metadata.idx, 12 step group,
// plus primary-key join via GeneratorMetadata.step_indices (field 3) -> steps.idx.
func loadStepTimestamps(
	conn *sql.DB,
	parsedRows []parsedGenRow,
	incremental bool,
	neededResp map[string]struct{},
	neededGenIdx map[int64]struct{},
	neededStepIdx map[int64]struct{},
	neededGroup map[string]struct{},
) (stepTimeIndex, error) {
	out := stepTimeIndex{
		byResponse: map[string]int64{},
		byGenIdx:   map[int64]int64{},
		byStepIdx:  map[int64]int64{},
		byGroup:    map[string]int64{},
	}
	hasSteps, err := hasSQLiteTable(conn, "steps")
	if err != nil {
		return stepTimeIndex{}, err
	}
	if !hasSteps {
		return out, nil
	}
	out.hasTable = true

	// Fast O(log N) tail scan on incremental polls when GeneratorMetadata provides step_indices.
	if incremental && len(neededStepIdx) > 0 {
		minStep := int64(math.MaxInt64)
		for sidx := range neededStepIdx {
			if sidx < minStep {
				minStep = sidx
			}
		}
		floorIdx := max(minStep-16, 0)
		if rows, qerr := conn.Query("SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL AND idx >= ?", floorIdx); qerr == nil {
			if serr := scanStepRows(rows, true, &out, neededResp, neededGenIdx, neededStepIdx, neededGroup); serr != nil {
				return stepTimeIndex{}, serr
			}
			if allRowsExactlyMatched(parsedRows, out) {
				return out, nil
			}
		}
	}

	rows, err := conn.Query("SELECT idx, metadata FROM steps WHERE metadata IS NOT NULL")
	hasIdxCol := true
	if err != nil {
		hasIdxCol = false
		rows, err = conn.Query("SELECT metadata FROM steps WHERE metadata IS NOT NULL")
		if err != nil {
			return stepTimeIndex{}, err
		}
	}
	if err := scanStepRows(rows, hasIdxCol, &out, neededResp, neededGenIdx, neededStepIdx, neededGroup); err != nil {
		return stepTimeIndex{}, err
	}
	return out, nil
}

func hasSQLiteTable(conn *sql.DB, name string) (bool, error) {
	var one int
	err := conn.QueryRow("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", name).Scan(&one)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

type agCheckpoint struct {
	maxIdx       int64
	count        int64
	sumBytes     int64
	settledCount int64
	settledBytes int64
	unresolved   bool
	tailTag      string
}

func (c agCheckpoint) encode() string {
	u := 0
	if c.unresolved {
		u = 1
	}
	tag := c.tailTag
	if tag == "" {
		tag = "-"
	}
	return fmt.Sprintf("v2:%d:%d:%d:%d:%d:%d:%s", c.maxIdx, c.count, c.sumBytes, c.settledCount, c.settledBytes, u, tag)
}

func parseAGCheckpoint(raw *string) (agCheckpoint, bool) {
	if raw == nil {
		return agCheckpoint{}, false
	}
	parts := strings.Split(*raw, ":")
	if len(parts) != 8 || parts[0] != "v2" || parts[7] == "" {
		return agCheckpoint{}, false
	}
	maxIdx, e1 := strconv.ParseInt(parts[1], 10, 64)
	count, e2 := strconv.ParseInt(parts[2], 10, 64)
	sumBytes, e3 := strconv.ParseInt(parts[3], 10, 64)
	settledCount, e4 := strconv.ParseInt(parts[4], 10, 64)
	settledBytes, e5 := strconv.ParseInt(parts[5], 10, 64)
	u, e6 := strconv.Atoi(parts[6])
	if e1 != nil || e2 != nil || e3 != nil || e4 != nil || e5 != nil || e6 != nil || (u != 0 && u != 1) {
		return agCheckpoint{}, false
	}
	return agCheckpoint{
		maxIdx:       maxIdx,
		count:        count,
		sumBytes:     sumBytes,
		settledCount: settledCount,
		settledBytes: settledBytes,
		unresolved:   u == 1,
		tailTag:      parts[7],
	}, true
}

func activeWalModifiedMs(path string) (int64, bool) {
	walInfo, err := os.Stat(path + "-wal")
	if err != nil || !walInfo.Mode().IsRegular() || walInfo.Size() <= 0 {
		return 0, false
	}
	return walInfo.ModTime().UnixMilli(), true
}

func fileModifiedMs(path string) (int64, bool) {
	info, err := os.Stat(path)
	if err != nil {
		return 0, false
	}
	ms := info.ModTime().UnixMilli()
	if walMs, ok := activeWalModifiedMs(path); ok && walMs > ms {
		ms = walMs
	}
	return ms, true
}

func readAntigravityDB(path string, checkpoint *string) (itemReadResult, error) {
	failed := errors.New("failed to read Antigravity conversation database")
	conn, err := openReadOnlyDB(path)
	if err != nil {
		return itemReadResult{}, failed
	}
	defer conn.Close()

	found, err := hasSQLiteTable(conn, "gen_metadata")
	if err != nil {
		return itemReadResult{}, failed
	}
	if !found {
		return itemReadResult{}, nil
	}

	prev, hasPrev := parseAGCheckpoint(checkpoint)
	prevMax := int64(-1)
	if hasPrev {
		prevMax = prev.maxIdx
	}

	// Compute current total summary, settled prefix summary (idx < maxIdx, immune to Antigravity's
	// tail-row prompt compaction when row maxIdx+1 is appended), and previous settled prefix in one pass.
	var maxIdx, count, sumBytes, settledCount, settledBytes, prefixCount, prefixBytes int64
	if err := conn.QueryRow(`
		WITH m AS (SELECT COALESCE(MAX(idx), -1) AS max_idx FROM gen_metadata WHERE data IS NOT NULL)
		SELECT
			m.max_idx,
			COUNT(g.idx),
			COALESCE(SUM(octet_length(g.data)), 0),
			COALESCE(SUM(CASE WHEN g.idx < m.max_idx THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN g.idx < m.max_idx THEN octet_length(g.data) ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN g.idx < ?1 THEN 1 ELSE 0 END), 0),
			COALESCE(SUM(CASE WHEN g.idx < ?1 THEN octet_length(g.data) ELSE 0 END), 0)
		FROM m
		LEFT JOIN gen_metadata g ON g.data IS NOT NULL`, prevMax).Scan(
		&maxIdx, &count, &sumBytes, &settledCount, &settledBytes, &prefixCount, &prefixBytes,
	); err != nil {
		return itemReadResult{}, failed
	}

	nextCP := agCheckpoint{
		maxIdx:       maxIdx,
		count:        count,
		sumBytes:     sumBytes,
		settledCount: settledCount,
		settledBytes: settledBytes,
	}

	if hasPrev && !prev.unresolved {
		if maxIdx < 0 && prev.maxIdx < 0 && count == 0 && sumBytes == 0 {
			next := prev.encode()
			return itemReadResult{Checkpoint: &next, Appended: true}, nil
		}
		if prev.maxIdx >= 0 && maxIdx >= prev.maxIdx && count >= prev.settledCount+1 &&
			prefixCount == prev.settledCount && prefixBytes == prev.settledBytes {
			return readAntigravityRows(conn, path, &prev.maxIdx, nextCP, prev.tailTag)
		}
	}

	return readAntigravityRows(conn, path, nil, nextCP, "")
}

func readAntigravityRows(conn *sql.DB, path string, startIdx *int64, nextCP agCheckpoint, prevTailTag string) (itemReadResult, error) {
	failed := errors.New("failed to read Antigravity conversation database")
	var (
		rows *sql.Rows
		err  error
	)
	if startIdx != nil {
		rows, err = conn.Query("SELECT idx, data FROM gen_metadata WHERE data IS NOT NULL AND idx >= ? ORDER BY idx ASC", *startIdx)
	} else {
		rows, err = conn.Query("SELECT idx, data FROM gen_metadata WHERE data IS NOT NULL ORDER BY idx ASC")
	}
	if err != nil {
		return itemReadResult{}, failed
	}
	defer rows.Close()

	var parsedRows []parsedGenRow
	neededResp := map[string]struct{}{}
	neededGenIdx := map[int64]struct{}{}
	neededStepIdx := map[int64]struct{}{}
	neededGroup := map[string]struct{}{}

	for rows.Next() {
		var idx int64
		var blob []byte
		if err := rows.Scan(&idx, &blob); err != nil {
			return itemReadResult{}, failed
		}
		parsed, ok := parseGenMetadata(blob)
		if !ok {
			continue
		}
		parsedRows = append(parsedRows, parsedGenRow{idx: idx, gen: parsed})
		neededGenIdx[idx] = struct{}{}
		for _, sidx := range parsed.stepIndices {
			neededStepIdx[sidx] = struct{}{}
		}
		if parsed.responseID != nil {
			neededResp[*parsed.responseID] = struct{}{}
		}
		if parsed.stepID != nil {
			neededGroup[*parsed.stepID] = struct{}{}
		}
	}
	if rows.Err() != nil {
		return itemReadResult{}, failed
	}
	_ = rows.Close()

	var steps stepTimeIndex
	if len(parsedRows) > 0 {
		steps, err = loadStepTimestamps(conn, parsedRows, startIdx != nil, neededResp, neededGenIdx, neededStepIdx, neededGroup)
		if err != nil {
			return itemReadResult{}, failed
		}
	}

	var defaultMs int64
	hasDefault := false
	loadedDefault := false
	loadDefault := func() (int64, bool) {
		if !loadedDefault {
			loadedDefault = true
			defaultMs, hasDefault = trajectoryCreatedMs(conn)
			if !hasDefault {
				defaultMs, hasDefault = fileModifiedMs(path)
			}
		}
		return defaultMs, hasDefault
	}

	activeWalMs, hasActiveWal := activeWalModifiedMs(path)
	pathHash := opaqueHash(path)
	events := make([]scannedEvent, 0, len(parsedRows))
	unresolved := false
	startTag := "-"
	nextCP.tailTag = "-"
	var lastKnownMs int64

	for _, r := range parsedRows {
		parsed := r.gen
		var occurred int64
		known, exact := false, false
		if parsed.responseID != nil {
			if ms, ok := steps.byResponse[*parsed.responseID]; ok {
				occurred, known, exact = ms, true, true
			}
		}
		if !known {
			if ms, ok := steps.byGenIdx[r.idx]; ok {
				occurred, known, exact = ms, true, true
			}
		}
		if !known && len(parsed.stepIndices) > 0 {
			for _, sidx := range parsed.stepIndices {
				if ms, ok := steps.byStepIdx[sidx]; ok && (!known || ms < occurred) {
					occurred, known, exact = ms, true, true
				}
			}
		}
		if !known && parsed.stepID != nil {
			if ms, ok := steps.byGroup[*parsed.stepID]; ok {
				occurred, known = ms, true
			}
		}
		if (steps.hasTable && (!known || (!exact && steps.hasExact))) || (r.idx == nextCP.maxIdx && parsed.responseID == nil) {
			unresolved = true
		}
		if known && occurred > lastKnownMs {
			lastKnownMs = occurred
		}
		if !known {
			// On resumed multi-day conversations, never backdate new tail generations behind
			// already-recorded steps/generations or an actively written WAL onto day-1 trajectoryCreatedMs.
			bestRecent := max(lastKnownMs, steps.latestMs)
			if bestRecent > 0 && hasActiveWal && activeWalMs > bestRecent {
				bestRecent = activeWalMs
			}
			if bestRecent > 0 {
				occurred, known = bestRecent, true
			} else {
				occurred, known = loadDefault()
			}
		}
		if !known {
			continue
		}
		key := fmt.Sprintf("idx-%s-%d", pathHash, r.idx)
		if parsed.responseID != nil {
			key = "response-" + *parsed.responseID
		}
		tag := opaqueHash(key)
		if startIdx != nil && r.idx == *startIdx {
			startTag = tag
		}
		if r.idx == nextCP.maxIdx {
			nextCP.tailTag = tag
		}
		events = append(events, scannedEvent{
			Key:          key,
			OccurredAtMs: occurred,
			Model:        parsed.model,
			Usage:        parsed.usage,
			EventCount:   1,
		})
	}
	if startIdx != nil && startTag != prevTailTag {
		nextCP.tailTag = ""
		return readAntigravityRows(conn, path, nil, nextCP, "")
	}
	nextCP.unresolved = unresolved
	encoded := nextCP.encode()
	return itemReadResult{
		Events:     events,
		Checkpoint: &encoded,
		Appended:   startIdx != nil,
	}, nil
}
