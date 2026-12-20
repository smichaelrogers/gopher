package board

// MoveFlag categorizes special move mechanics so MakeMove/UnmakeMove do not
// have to re-infer them from the board state.
type MoveFlag uint8

const (
	FlagQuiet         MoveFlag = 0
	FlagDoublePush    MoveFlag = 1 // Pawn advances two squares from its starting rank
	FlagKingCastle    MoveFlag = 2 // O-O
	FlagQueenCastle   MoveFlag = 3 // O-O-O
	FlagCapture       MoveFlag = 4 // Standard capture
	FlagEnPassant     MoveFlag = 5 // En passant capture
	FlagPromotion     MoveFlag = 8 // Bit 3 marks any promotion (combine with FlagCapture for promo-capture)
	FlagPromoCapture  MoveFlag = FlagPromotion | FlagCapture
)

// Move packs a chess move into a single uint32 so move lists are tiny,
// cache-friendly, and cheap to store in the Transposition Table.
//
// Bit layout (20 bits used):
//   - Bits  0..5  (6 bits): From square (0..63)
//   - Bits  6..11 (6 bits): To square (0..63)
//   - Bits 12..15 (4 bits): Promotion PieceType (0 if none, Knight..Queen otherwise)
//   - Bits 16..19 (4 bits): MoveFlag
type Move uint32

// NullMove represents the absence of a move.
const NullMove Move = 0

// NewMove constructs a packed Move.
func NewMove(from, to Square, promo PieceType, flag MoveFlag) Move {
	return Move(uint32(from) |
		(uint32(to) << 6) |
		(uint32(promo) << 12) |
		(uint32(flag) << 16))
}

// From returns the origin square.
func (m Move) From() Square {
	return Square(m & 0x3F)
}

// To returns the destination square.
func (m Move) To() Square {
	return Square((m >> 6) & 0x3F)
}

// Promotion returns the promoted PieceType, or NoPieceType if not a promotion.
func (m Move) Promotion() PieceType {
	return PieceType((m >> 12) & 0xF)
}

// Flag returns the MoveFlag.
func (m Move) Flag() MoveFlag {
	return MoveFlag((m >> 16) & 0xF)
}

// IsCapture reports whether the move captures an opponent piece (including en passant).
func (m Move) IsCapture() bool {
	f := m.Flag()
	return f == FlagCapture || f == FlagEnPassant || f == FlagPromoCapture
}

// IsPromotion reports whether the move promotes a pawn.
func (m Move) IsPromotion() bool {
	return m.Flag()&FlagPromotion != 0
}

// IsTactical reports whether a move is a capture or promotion (used by quiescence search).
func (m Move) IsTactical() bool {
	return m.IsCapture() || m.IsPromotion()
}

// UCI returns the move in standard UCI long-algebraic format (e.g. "e2e4", "e7e8q").
func (m Move) UCI() string {
	if m == NullMove {
		return "0000"
	}
	s := m.From().String() + m.To().String()
	switch m.Promotion() {
	case Knight:
		s += "n"
	case Bishop:
		s += "b"
	case Rook:
		s += "r"
	case Queen:
		s += "q"
	}
	return s
}

// String implements fmt.Stringer using UCI format.
func (m Move) String() string {
	return m.UCI()
}

// MaxMoves is a safe upper bound on legal moves in any reachable chess position
// (the known maximum is 218).
const MaxMoves = 256

// MoveList is a fixed-capacity stack-allocated list of moves. Using a fixed array
// avoids heap allocations in the hot search loop, drastically reducing GC pressure.
type MoveList struct {
	Moves [MaxMoves]Move
	Count int
}

// Add appends a move to the list.
func (ml *MoveList) Add(m Move) {
	ml.Moves[ml.Count] = m
	ml.Count++
}

// Slice returns the active moves as a slice view without allocating.
func (ml *MoveList) Slice() []Move {
	return ml.Moves[:ml.Count]
}
