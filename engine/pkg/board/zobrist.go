package board

// Zobrist hashing maps any chess position to a 64-bit pseudo-random signature.
// Because XOR is its own inverse (a ^ b ^ b == a), we can update the hash
// incrementally in O(1) time during MakeMove instead of re-hashing all 64 squares.
//
// We use a deterministic xorshift64* PRNG with a fixed seed so hashes are
// reproducible across runs and platforms (including WASM).

var (
	// zobristPiece[piece][square] gives the random key for a piece on a square.
	// Indexed by Piece (0..15) and Square (0..63).
	zobristPiece [16][64]uint64

	// zobristSide is XORed in when it is Black's turn to move.
	zobristSide uint64

	// zobristCastling[rights] gives the random key for each of the 16 castling masks.
	zobristCastling [16]uint64

	// zobristEnPassant[file] gives the random key when an en passant square exists on file 0..7.
	zobristEnPassant [8]uint64
)

func init() {
	// Deterministic seed for reproducible Zobrist tables.
	state := uint64(0x9E3779B97F4A7C15)
	nextRand := func() uint64 {
		state ^= state >> 12
		state ^= state << 25
		state ^= state >> 27
		return state * 0x2545F4914F6CDD1D
	}

	for p := 0; p < 16; p++ {
		for sq := 0; sq < 64; sq++ {
			zobristPiece[p][sq] = nextRand()
		}
	}
	zobristSide = nextRand()
	for i := 0; i < 16; i++ {
		zobristCastling[i] = nextRand()
	}
	for f := 0; f < 8; f++ {
		zobristEnPassant[f] = nextRand()
	}
}

// ComputeHash computes the Zobrist hash of the position from scratch.
// This is used after parsing a FEN and in unit tests to verify that
// incremental hash updates in MakeMove stay 100% consistent.
func (p *Position) ComputeHash() uint64 {
	var h uint64
	for sq := Square(0); sq < 64; sq++ {
		piece := p.Squares[sq]
		if piece != Empty {
			h ^= zobristPiece[piece][sq]
		}
	}
	if p.SideToMove == Black {
		h ^= zobristSide
	}
	h ^= zobristCastling[p.Castling]
	if p.EnPassant != NoSquare {
		h ^= zobristEnPassant[p.EnPassant.File()]
	}
	return h
}
