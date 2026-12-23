package search

import (
	"sync/atomic"

	"gopher/pkg/board"
)

// TTFlag indicates whether a Transposition Table score is exact or a bound
// produced by an alpha-beta cutoff.
type TTFlag uint8

const (
	TTNone  TTFlag = 0
	TTExact TTFlag = 1 // Score was strictly inside (alpha, beta)
	TTLower TTFlag = 2 // Beta cutoff: true score is >= stored score (fail-high)
	TTUpper TTFlag = 3 // Failed low: true score is <= stored score (fail-low)
)

// TTEntry is the unpacked value returned by TranspositionTable.Probe.
type TTEntry struct {
	BestMove board.Move
	Score    int
	Depth    int
	Flag     TTFlag
}

// atomicTTEntry stores a single Transposition Table slot using two atomic
// 64-bit words and XOR key verification (Ben-Or's lockless hashing technique
// implemented with sync/atomic so it is 100% free of data races under Go's
// memory model and `-race` detector).
//
// Packed `data` layout (52 bits used):
//   - Bits  0..19 (20 bits): Move
//   - Bits 20..35 (16 bits): Score (int16)
//   - Bits 36..43 ( 8 bits): Depth (uint8)
//   - Bits 44..45 ( 2 bits): TTFlag
//   - Bits 46..51 ( 6 bits): Generation (uint8, 0..63)
type atomicTTEntry struct {
	keyXORData atomic.Uint64
	data       atomic.Uint64
}

func packTTData(move board.Move, score int, depth int, flag TTFlag, gen uint8) uint64 {
	if depth < 0 {
		depth = 0
	}
	if depth > 255 {
		depth = 255
	}
	return (uint64(move) & 0xFFFFF) |
		(uint64(uint16(int16(score))) << 20) |
		(uint64(uint8(depth)) << 36) |
		(uint64(flag&0x3) << 44) |
		(uint64(gen&0x3F) << 46)
}

func unpackTTData(d uint64) (move board.Move, score int, depth int, flag TTFlag, gen uint8) {
	move = board.Move(d & 0xFFFFF)
	score = int(int16((d >> 20) & 0xFFFF))
	depth = int((d >> 36) & 0xFF)
	flag = TTFlag((d >> 44) & 0x3)
	gen = uint8((d >> 46) & 0x3F)
	return
}

// TranspositionTable caches previously evaluated positions indexed by Zobrist hash.
// It is safe for concurrent use by multiple Lazy SMP worker goroutines without locks.
type TranspositionTable struct {
	entries []atomicTTEntry
	mask    uint64
	gen     atomic.Uint32
}

// NewTranspositionTable allocates a power-of-two table fitting within sizeMB megabytes.
func NewTranspositionTable(sizeMB int) *TranspositionTable {
	if sizeMB < 1 {
		sizeMB = 1
	}
	const entrySize = 16 // two uint64s
	maxEntries := uint64(sizeMB) * 1024 * 1024 / entrySize

	// Round down to the largest power of two so indexing is a fast bitwise AND.
	count := uint64(1)
	for count<<1 <= maxEntries {
		count <<= 1
	}

	return &TranspositionTable{
		entries: make([]atomicTTEntry, count),
		mask:    count - 1,
	}
}

// Clear wipes all entries in the table (e.g. on UCI `ucinewgame`).
func (tt *TranspositionTable) Clear() {
	for i := range tt.entries {
		tt.entries[i].keyXORData.Store(0)
		tt.entries[i].data.Store(0)
	}
	tt.gen.Store(0)
}

// NewSearch advances the table generation counter so entries from previous
// searches are preferred for replacement when slots collide.
func (tt *TranspositionTable) NewSearch() {
	tt.gen.Add(1)
}

// Size returns the number of slots in the table.
func (tt *TranspositionTable) Size() int {
	return len(tt.entries)
}

// Probe looks up hash in the table. It returns (entry, true) on a verified hit.
func (tt *TranspositionTable) Probe(hash uint64) (TTEntry, bool) {
	slot := &tt.entries[hash&tt.mask]
	d := slot.data.Load()
	k := slot.keyXORData.Load()

	// If another goroutine is mid-write, k^d won't match hash and we safely miss.
	if d == 0 || (k^d) != hash {
		return TTEntry{}, false
	}

	move, score, depth, flag, _ := unpackTTData(d)
	if flag == TTNone {
		return TTEntry{}, false
	}
	return TTEntry{
		BestMove: move,
		Score:    score,
		Depth:    depth,
		Flag:     flag,
	}, true
}

// Store writes an entry into the table using a depth-preferred + age replacement
// strategy. It returns (stored, overwritten) for statistics tracking.
func (tt *TranspositionTable) Store(hash uint64, move board.Move, score int, depth int, flag TTFlag) (stored bool, overwritten bool) {
	slot := &tt.entries[hash&tt.mask]
	curGen := uint8(tt.gen.Load() & 0x3F)

	oldData := slot.data.Load()
	oldKey := slot.keyXORData.Load() ^ oldData

	if oldData != 0 {
		_, _, oldDepth, _, oldGen := unpackTTData(oldData)
		samePos := oldKey == hash
		// Keep a much deeper entry from the current search unless it's the same
		// position with an exact bound or equal/greater depth.
		if oldGen == curGen && !samePos && oldDepth > depth+2 {
			return false, false
		}
		if oldGen == curGen && samePos && flag != TTExact && oldDepth > depth {
			return false, false
		}
		overwritten = !samePos
	}

	newData := packTTData(move, score, depth, flag, curGen)
	slot.data.Store(newData)
	slot.keyXORData.Store(hash ^ newData)
	return true, overwritten
}

// HashFullPermille estimates table occupancy in per-mille (0..1000) by sampling
// the first 1000 slots, matching the UCI `hashfull` specification.
func (tt *TranspositionTable) HashFullPermille() int {
	curGen := uint8(tt.gen.Load() & 0x3F)
	limit := 1000
	if len(tt.entries) < limit {
		limit = len(tt.entries)
	}
	used := 0
	for i := 0; i < limit; i++ {
		d := tt.entries[i].data.Load()
		if d != 0 {
			_, _, _, flag, gen := unpackTTData(d)
			if flag != TTNone && gen == curGen {
				used++
			}
		}
	}
	if limit < 1000 {
		return used * 1000 / limit
	}
	return used
}

// scoreToTT converts a root-relative mate score into a node-relative mate score
// so it stays accurate when retrieved at a different search ply.
func scoreToTT(score, ply int) int {
	if score > MateThreshold {
		return score + ply
	}
	if score < -MateThreshold {
		return score - ply
	}
	return score
}

// scoreFromTT converts a stored node-relative mate score back to root-relative.
func scoreFromTT(score, ply int) int {
	if score > MateThreshold {
		return score - ply
	}
	if score < -MateThreshold {
		return score + ply
	}
	return score
}
