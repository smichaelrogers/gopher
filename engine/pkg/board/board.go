package board

import (
	"fmt"
	"strconv"
	"strings"
)

// StartFEN is the standard starting position in Forsyth-Edwards Notation.
const StartFEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"

// castlingMask[sq] is ANDed with Position.Castling whenever a piece moves from
// or to square sq. This cleanly clears castling rights when a king moves, a rook
// moves, or an unmoved rook is captured on its home square.
var castlingMask [64]CastlingRights

func init() {
	for i := range castlingMask {
		castlingMask[i] = CastleAll
	}
	castlingMask[A1] &^= CastleWhiteQueen
	castlingMask[E1] &^= CastleWhiteKing | CastleWhiteQueen
	castlingMask[H1] &^= CastleWhiteKing
	castlingMask[A8] &^= CastleBlackQueen
	castlingMask[E8] &^= CastleBlackKing | CastleBlackQueen
	castlingMask[H8] &^= CastleBlackKing
}

// UndoInfo captures the irreversible state overwritten by MakeMove so that
// UnmakeMove can restore the position exactly without copying the whole board.
type UndoInfo struct {
	Captured      Piece
	Castling      CastlingRights
	EnPassant     Square
	HalfMoveClock int
	Hash          uint64
}

// Position represents a complete chess game state using a readable 8x8 array.
type Position struct {
	// Squares holds the 64 squares of the board indexed 0 (a1) through 63 (h8).
	Squares [64]Piece

	// KingSq caches each side's king square so check detection is O(1) to locate.
	KingSq [2]Square

	// SideToMove is the color whose turn it is to play.
	SideToMove Color

	// Castling tracks remaining castling rights (KQkq).
	Castling CastlingRights

	// EnPassant is the target square behind a pawn that just double-pushed, or NoSquare.
	EnPassant Square

	// HalfMoveClock counts half-moves since the last pawn move or capture (for the 50-move rule).
	HalfMoveClock int

	// FullMoveNumber starts at 1 and increments after each Black move.
	FullMoveNumber int

	// Hash is the incrementally maintained 64-bit Zobrist hash of the current position.
	Hash uint64

	// HashHistory stores the Zobrist hash of every prior position in the current
	// game/search path, enabling fast repetition detection.
	HashHistory []uint64
}

// NewStartPosition returns a Position initialized to the standard chess starting layout.
func NewStartPosition() *Position {
	pos, err := FromFEN(StartFEN)
	if err != nil {
		panic("invalid built-in StartFEN: " + err.Error())
	}
	return pos
}

// Clone returns an independent deep copy of the Position. This is used when
// spawning Lazy SMP worker goroutines so each goroutine owns its own board.
func (p *Position) Clone() *Position {
	cp := *p
	cp.HashHistory = make([]uint64, len(p.HashHistory), len(p.HashHistory)+64)
	copy(cp.HashHistory, p.HashHistory)
	return &cp
}

// FromFEN parses a Forsyth-Edwards Notation string into a Position.
func FromFEN(fen string) (*Position, error) {
	fields := strings.Fields(fen)
	if len(fields) < 4 {
		return nil, fmt.Errorf("FEN requires at least 4 fields, got %d", len(fields))
	}

	pos := &Position{
		KingSq:         [2]Square{NoSquare, NoSquare},
		EnPassant:      NoSquare,
		FullMoveNumber: 1,
		HashHistory:    make([]uint64, 0, 128),
	}

	// 1. Piece placement (ranks 8 down to 1).
	ranks := strings.Split(fields[0], "/")
	if len(ranks) != 8 {
		return nil, fmt.Errorf("FEN board must have 8 ranks, got %d", len(ranks))
	}
	for rIdx, rankStr := range ranks {
		rank := 7 - rIdx
		file := 0
		for i := 0; i < len(rankStr); i++ {
			ch := rankStr[i]
			if ch >= '1' && ch <= '8' {
				file += int(ch - '0')
			} else {
				piece, ok := PieceFromChar(ch)
				if !ok {
					return nil, fmt.Errorf("invalid FEN piece %q", ch)
				}
				if file >= 8 {
					return nil, fmt.Errorf("rank %d overflows 8 files", rank+1)
				}
				sq := NewSquare(file, rank)
				pos.Squares[sq] = piece
				if piece == WhiteKing {
					pos.KingSq[White] = sq
				} else if piece == BlackKing {
					pos.KingSq[Black] = sq
				}
				file++
			}
		}
		if file != 8 {
			return nil, fmt.Errorf("rank %d has %d files instead of 8", rank+1, file)
		}
	}

	// 2. Active color.
	switch fields[1] {
	case "w":
		pos.SideToMove = White
	case "b":
		pos.SideToMove = Black
	default:
		return nil, fmt.Errorf("invalid side to move %q", fields[1])
	}

	// 3. Castling availability.
	if fields[2] != "-" {
		for i := 0; i < len(fields[2]); i++ {
			switch fields[2][i] {
			case 'K':
				pos.Castling |= CastleWhiteKing
			case 'Q':
				pos.Castling |= CastleWhiteQueen
			case 'k':
				pos.Castling |= CastleBlackKing
			case 'q':
				pos.Castling |= CastleBlackQueen
			default:
				return nil, fmt.Errorf("invalid castling char %q", fields[2][i])
			}
		}
	}

	// 4. En passant target square.
	if fields[3] != "-" {
		sq, err := ParseSquare(fields[3])
		if err != nil {
			return nil, fmt.Errorf("invalid en passant square: %w", err)
		}
		pos.EnPassant = sq
	}

	// 5. Optional halfmove clock.
	if len(fields) >= 5 {
		hm, err := strconv.Atoi(fields[4])
		if err != nil || hm < 0 {
			return nil, fmt.Errorf("invalid halfmove clock %q", fields[4])
		}
		pos.HalfMoveClock = hm
	}

	// 6. Optional fullmove number.
	if len(fields) >= 6 {
		fm, err := strconv.Atoi(fields[5])
		if err != nil || fm < 1 {
			return nil, fmt.Errorf("invalid fullmove number %q", fields[5])
		}
		pos.FullMoveNumber = fm
	}

	pos.Hash = pos.ComputeHash()
	return pos, nil
}

// FEN serializes the Position back to a standard FEN string.
func (p *Position) FEN() string {
	var sb strings.Builder

	for rank := 7; rank >= 0; rank-- {
		empty := 0
		for file := 0; file < 8; file++ {
			piece := p.Squares[NewSquare(file, rank)]
			if piece == Empty {
				empty++
			} else {
				if empty > 0 {
					sb.WriteByte(byte('0' + empty))
					empty = 0
				}
				sb.WriteByte(piece.Char())
			}
		}
		if empty > 0 {
			sb.WriteByte(byte('0' + empty))
		}
		if rank > 0 {
			sb.WriteByte('/')
		}
	}

	if p.SideToMove == White {
		sb.WriteString(" w ")
	} else {
		sb.WriteString(" b ")
	}

	sb.WriteString(p.Castling.String())
	sb.WriteByte(' ')
	sb.WriteString(p.EnPassant.String())
	sb.WriteString(fmt.Sprintf(" %d %d", p.HalfMoveClock, p.FullMoveNumber))
	return sb.String()
}

// MakeMove applies a move to the position, updating the board, king square,
// castling rights, en passant square, move clocks, and Zobrist hash incrementally.
// It returns an UndoInfo value that must be passed to UnmakeMove to revert the move.
func (p *Position) MakeMove(m Move) UndoInfo {
	undo := UndoInfo{
		Castling:      p.Castling,
		EnPassant:     p.EnPassant,
		HalfMoveClock: p.HalfMoveClock,
		Hash:          p.Hash,
	}

	// Record current hash before mutating so repetition checks can inspect it.
	p.HashHistory = append(p.HashHistory, p.Hash)

	from := m.From()
	to := m.To()
	flag := m.Flag()
	us := p.SideToMove
	piece := p.Squares[from]

	// XOR out old en passant and castling keys before changing them.
	if p.EnPassant != NoSquare {
		p.Hash ^= zobristEnPassant[p.EnPassant.File()]
	}
	p.Hash ^= zobristCastling[p.Castling]

	p.EnPassant = NoSquare
	p.HalfMoveClock++

	// Handle capture (standard or en passant).
	if flag == FlagEnPassant {
		capSq := NewSquare(to.File(), from.Rank())
		captured := p.Squares[capSq]
		undo.Captured = captured
		p.Squares[capSq] = Empty
		p.Hash ^= zobristPiece[captured][capSq]
		p.HalfMoveClock = 0
	} else {
		captured := p.Squares[to]
		undo.Captured = captured
		if captured != Empty {
			p.Hash ^= zobristPiece[captured][to]
			p.HalfMoveClock = 0
		}
	}

	// Remove moving piece from its origin square.
	p.Squares[from] = Empty
	p.Hash ^= zobristPiece[piece][from]

	if piece.Type() == Pawn {
		p.HalfMoveClock = 0
	}

	// Place moving (or promoted) piece on its destination square.
	placedPiece := piece
	if m.IsPromotion() {
		placedPiece = MakePiece(us, m.Promotion())
	}
	p.Squares[to] = placedPiece
	p.Hash ^= zobristPiece[placedPiece][to]

	// Update cached king square and move the rook for castling.
	if piece.Type() == King {
		p.KingSq[us] = to
		if flag == FlagKingCastle {
			rookFrom := NewSquare(7, from.Rank())
			rookTo := NewSquare(5, from.Rank())
			rook := p.Squares[rookFrom]
			p.Squares[rookFrom] = Empty
			p.Squares[rookTo] = rook
			p.Hash ^= zobristPiece[rook][rookFrom] ^ zobristPiece[rook][rookTo]
		} else if flag == FlagQueenCastle {
			rookFrom := NewSquare(0, from.Rank())
			rookTo := NewSquare(3, from.Rank())
			rook := p.Squares[rookFrom]
			p.Squares[rookFrom] = Empty
			p.Squares[rookTo] = rook
			p.Hash ^= zobristPiece[rook][rookFrom] ^ zobristPiece[rook][rookTo]
		}
	}

	// Set new en passant square on a double pawn push.
	if flag == FlagDoublePush {
		p.EnPassant = Square((int(from) + int(to)) / 2)
		p.Hash ^= zobristEnPassant[p.EnPassant.File()]
	}

	// Update castling rights and XOR the new castling key in.
	p.Castling &= castlingMask[from] & castlingMask[to]
	p.Hash ^= zobristCastling[p.Castling]

	// Toggle side to move and update fullmove counter.
	if us == Black {
		p.FullMoveNumber++
	}
	p.SideToMove = us.Opponent()
	p.Hash ^= zobristSide

	return undo
}

// UnmakeMove reverts a move previously applied by MakeMove.
func (p *Position) UnmakeMove(m Move, undo UndoInfo) {
	// Restore side to move and fullmove counter.
	p.SideToMove = p.SideToMove.Opponent()
	us := p.SideToMove
	if us == Black {
		p.FullMoveNumber--
	}

	from := m.From()
	to := m.To()
	flag := m.Flag()

	// Determine the original moving piece (a pawn if this was a promotion).
	movedPiece := p.Squares[to]
	if m.IsPromotion() {
		movedPiece = MakePiece(us, Pawn)
	}

	// Put the moving piece back on 'from'.
	p.Squares[from] = movedPiece

	// Restore any captured piece (or clear 'to').
	if flag == FlagEnPassant {
		p.Squares[to] = Empty
		capSq := NewSquare(to.File(), from.Rank())
		p.Squares[capSq] = undo.Captured
	} else {
		p.Squares[to] = undo.Captured
	}

	// Restore cached king square and move castled rook back.
	if movedPiece.Type() == King {
		p.KingSq[us] = from
		if flag == FlagKingCastle {
			rookFrom := NewSquare(7, from.Rank())
			rookTo := NewSquare(5, from.Rank())
			p.Squares[rookFrom] = p.Squares[rookTo]
			p.Squares[rookTo] = Empty
		} else if flag == FlagQueenCastle {
			rookFrom := NewSquare(0, from.Rank())
			rookTo := NewSquare(3, from.Rank())
			p.Squares[rookFrom] = p.Squares[rookTo]
			p.Squares[rookTo] = Empty
		}
	}

	// Restore irreversible state and pop hash history.
	p.Castling = undo.Castling
	p.EnPassant = undo.EnPassant
	p.HalfMoveClock = undo.HalfMoveClock
	p.Hash = undo.Hash
	p.HashHistory = p.HashHistory[:len(p.HashHistory)-1]
}

// MakeNullMove passes the turn to the opponent without moving any piece.
// Used by null-move pruning (if enabled) or analysis.
func (p *Position) MakeNullMove() UndoInfo {
	undo := UndoInfo{
		Castling:      p.Castling,
		EnPassant:     p.EnPassant,
		HalfMoveClock: p.HalfMoveClock,
		Hash:          p.Hash,
	}
	p.HashHistory = append(p.HashHistory, p.Hash)
	if p.EnPassant != NoSquare {
		p.Hash ^= zobristEnPassant[p.EnPassant.File()]
		p.EnPassant = NoSquare
	}
	p.SideToMove = p.SideToMove.Opponent()
	p.Hash ^= zobristSide
	p.HalfMoveClock++
	return undo
}

// UnmakeNullMove reverts MakeNullMove.
func (p *Position) UnmakeNullMove(undo UndoInfo) {
	p.SideToMove = p.SideToMove.Opponent()
	p.Castling = undo.Castling
	p.EnPassant = undo.EnPassant
	p.HalfMoveClock = undo.HalfMoveClock
	p.Hash = undo.Hash
	p.HashHistory = p.HashHistory[:len(p.HashHistory)-1]
}

// IsRepetition reports whether the current position has occurred before within
// the irreversible move window. During search, treating even a single prior
// occurrence (2-fold) as a draw avoids wasting time repeating loops; set
// minCount=2 for strict 3-fold repetition in game-over detection.
func (p *Position) IsRepetition(minPriorOccurrences int) bool {
	if p.HalfMoveClock < 4 || len(p.HashHistory) == 0 {
		return false
	}
	count := 0
	// Only positions with the same side to move can match (step back by 2 plies).
	// Stop once we pass the last irreversible move (HalfMoveClock).
	limit := len(p.HashHistory) - p.HalfMoveClock
	if limit < 0 {
		limit = 0
	}
	for i := len(p.HashHistory) - 2; i >= limit; i -= 2 {
		if p.HashHistory[i] == p.Hash {
			count++
			if count >= minPriorOccurrences {
				return true
			}
		}
	}
	return false
}

// IsFiftyMoveDraw reports whether 100 half-moves (50 full moves) have passed
// without a pawn move or capture.
func (p *Position) IsFiftyMoveDraw() bool {
	return p.HalfMoveClock >= 100
}

// HasNonPawnMaterial reports whether side c has at least one Knight, Bishop,
// Rook, or Queen. Used by Null-Move Pruning to avoid zugzwang in pure K+P endgames.
func (p *Position) HasNonPawnMaterial(c Color) bool {
	for sq := Square(0); sq < 64; sq++ {
		piece := p.Squares[sq]
		if piece != Empty && piece.Color() == c {
			pt := piece.Type()
			if pt != Pawn && pt != King {
				return true
			}
		}
	}
	return false
}

// IsInsufficientMaterial reports whether neither side has enough material to
// force checkmate (K vs K, K+N vs K, K+B vs K, or K+B vs K+B on same-colored squares).
func (p *Position) IsInsufficientMaterial() bool {
	var minorCount int
	var bishopColor [2]int // count of bishops on dark(0)/light(1) squares
	var totalBishops int

	for sq := Square(0); sq < 64; sq++ {
		piece := p.Squares[sq]
		if piece == Empty {
			continue
		}
		switch piece.Type() {
		case King:
			continue
		case Pawn, Rook, Queen:
			return false
		case Knight:
			minorCount++
			if minorCount > 1 {
				return false
			}
		case Bishop:
			minorCount++
			totalBishops++
			sqColor := (sq.File() + sq.Rank()) & 1
			bishopColor[sqColor]++
		}
	}

	if minorCount <= 1 {
		return true
	}
	// Two bishops total (one per side or same side) all on the same square color.
	if minorCount == totalBishops && (bishopColor[0] == 0 || bishopColor[1] == 0) {
		return true
	}
	return false
}

// ParseMoveUCI parses a UCI move string (e.g. "e2e4", "e7e8q") and verifies
// that it is legal in the current position.
func (p *Position) ParseMoveUCI(uciStr string) (Move, error) {
	uciStr = strings.ToLower(strings.TrimSpace(uciStr))
	var ml MoveList
	p.GenerateLegal(&ml)
	for i := 0; i < ml.Count; i++ {
		if ml.Moves[i].UCI() == uciStr {
			return ml.Moves[i], nil
		}
	}
	return NullMove, fmt.Errorf("illegal or unrecognized move %q", uciStr)
}

// Render returns an ASCII or Unicode diagram of the board for terminal display.
func (p *Position) Render(useUnicode bool) string {
	var sb strings.Builder
	sb.WriteString("  +---+---+---+---+---+---+---+---+\n")
	for rank := 7; rank >= 0; rank-- {
		sb.WriteString(fmt.Sprintf("%d |", rank+1))
		for file := 0; file < 8; file++ {
			piece := p.Squares[NewSquare(file, rank)]
			if useUnicode {
				sb.WriteString(" " + piece.Unicode() + " |")
			} else {
				ch := piece.Char()
				if ch == '.' {
					ch = ' '
				}
				sb.WriteString(fmt.Sprintf(" %c |", ch))
			}
		}
		sb.WriteString("\n  +---+---+---+---+---+---+---+---+\n")
	}
	sb.WriteString("    a   b   c   d   e   f   g   h\n")
	return sb.String()
}
