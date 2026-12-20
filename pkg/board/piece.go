package board

import "fmt"

// Color represents a side in chess (White or Black).
type Color uint8

const (
	White Color = 0
	Black Color = 1
)

// Opponent returns the opposite color.
func (c Color) Opponent() Color {
	return c ^ 1
}

// String returns "white" or "black".
func (c Color) String() string {
	if c == White {
		return "white"
	}
	return "black"
}

// PieceType represents the type of a chess piece without color.
type PieceType uint8

const (
	NoPieceType PieceType = iota
	Pawn
	Knight
	Bishop
	Rook
	Queen
	King
)

// Piece encodes both Color and PieceType in a single byte so our 8x8 board
// stays compact ([64]Piece = 64 bytes, fitting in a single CPU cache line!).
//
// Encoding:
//   - 0 represents an empty square (Empty).
//   - 1..6 are White pieces (WhitePawn .. WhiteKing).
//   - 9..14 are Black pieces (BlackPawn .. BlackKing).
//
// Bit 3 (value 8) is the color bit: 0 = White, 1 = Black.
// Bits 0..2 (mask 7) store the PieceType (1..6).
type Piece uint8

const (
	Empty Piece = 0

	WhitePawn   Piece = 1
	WhiteKnight Piece = 2
	WhiteBishop Piece = 3
	WhiteRook   Piece = 4
	WhiteQueen  Piece = 5
	WhiteKing   Piece = 6

	BlackPawn   Piece = 9
	BlackKnight Piece = 10
	BlackBishop Piece = 11
	BlackRook   Piece = 12
	BlackQueen  Piece = 13
	BlackKing   Piece = 14
)

// MakePiece combines a Color and a PieceType into a Piece.
func MakePiece(c Color, pt PieceType) Piece {
	if pt == NoPieceType {
		return Empty
	}
	return Piece(uint8(c)<<3 | uint8(pt))
}

// Type extracts the PieceType (Pawn..King, or NoPieceType if Empty).
func (p Piece) Type() PieceType {
	return PieceType(p & 7)
}

// Color extracts the Color of a non-empty piece.
func (p Piece) Color() Color {
	return Color(p >> 3)
}

// IsEmpty reports whether the square has no piece.
func (p Piece) IsEmpty() bool {
	return p == Empty
}

// Char returns the standard FEN character for the piece (uppercase for White,
// lowercase for Black, '.' for Empty).
func (p Piece) Char() byte {
	switch p {
	case WhitePawn:
		return 'P'
	case WhiteKnight:
		return 'N'
	case WhiteBishop:
		return 'B'
	case WhiteRook:
		return 'R'
	case WhiteQueen:
		return 'Q'
	case WhiteKing:
		return 'K'
	case BlackPawn:
		return 'p'
	case BlackKnight:
		return 'n'
	case BlackBishop:
		return 'b'
	case BlackRook:
		return 'r'
	case BlackQueen:
		return 'q'
	case BlackKing:
		return 'k'
	default:
		return '.'
	}
}

// Unicode returns a readable Unicode chess glyph for terminal display.
func (p Piece) Unicode() string {
	switch p {
	case WhiteKing:
		return "♔"
	case WhiteQueen:
		return "♕"
	case WhiteRook:
		return "♖"
	case WhiteBishop:
		return "♗"
	case WhiteKnight:
		return "♘"
	case WhitePawn:
		return "♙"
	case BlackKing:
		return "♚"
	case BlackQueen:
		return "♛"
	case BlackRook:
		return "♜"
	case BlackBishop:
		return "♝"
	case BlackKnight:
		return "♞"
	case BlackPawn:
		return "♟"
	default:
		return "·"
	}
}

// PieceFromChar converts a FEN character into a Piece.
func PieceFromChar(ch byte) (Piece, bool) {
	switch ch {
	case 'P':
		return WhitePawn, true
	case 'N':
		return WhiteKnight, true
	case 'B':
		return WhiteBishop, true
	case 'R':
		return WhiteRook, true
	case 'Q':
		return WhiteQueen, true
	case 'K':
		return WhiteKing, true
	case 'p':
		return BlackPawn, true
	case 'n':
		return BlackKnight, true
	case 'b':
		return BlackBishop, true
	case 'r':
		return BlackRook, true
	case 'q':
		return BlackQueen, true
	case 'k':
		return BlackKing, true
	default:
		return Empty, false
	}
}

// Square indexes the 8x8 board from 0 (a1) to 63 (h8).
//
// Layout:
//   - Rank 0 = rank 1 (a1=0 .. h1=7)
//   - Rank 7 = rank 8 (a8=56 .. h8=63)
//   - File 0 = file 'a', File 7 = file 'h'
//   - sq = rank*8 + file
type Square int8

const (
	NoSquare Square = -1

	A1 Square = 0
	B1 Square = 1
	C1 Square = 2
	D1 Square = 3
	E1 Square = 4
	F1 Square = 5
	G1 Square = 6
	H1 Square = 7

	A8 Square = 56
	B8 Square = 57
	C8 Square = 58
	D8 Square = 59
	E8 Square = 60
	F8 Square = 61
	G8 Square = 62
	H8 Square = 63
)

// NewSquare constructs a Square from zero-based file (0..7) and rank (0..7).
func NewSquare(file, rank int) Square {
	return Square(rank*8 + file)
}

// File returns the zero-based file (0 = 'a' .. 7 = 'h').
func (s Square) File() int {
	return int(s) & 7
}

// Rank returns the zero-based rank (0 = '1' .. 7 = '8').
func (s Square) Rank() int {
	return int(s) >> 3
}

// IsValid reports whether the square lies on the 8x8 board.
func (s Square) IsValid() bool {
	return s >= 0 && s < 64
}

// String formats a square in standard algebraic notation (e.g. "e4"), or "-" for NoSquare.
func (s Square) String() string {
	if !s.IsValid() {
		return "-"
	}
	return string([]byte{byte('a' + s.File()), byte('1' + s.Rank())})
}

// ParseSquare parses algebraic coordinates like "e4" into a Square.
func ParseSquare(str string) (Square, error) {
	if len(str) != 2 {
		return NoSquare, fmt.Errorf("invalid square %q", str)
	}
	f := int(str[0]) - 'a'
	r := int(str[1]) - '1'
	if f < 0 || f > 7 || r < 0 || r > 7 {
		return NoSquare, fmt.Errorf("square out of range %q", str)
	}
	return NewSquare(f, r), nil
}

// CastlingRights is a 4-bit mask tracking which castling moves remain legal.
type CastlingRights uint8

const (
	CastleNone       CastlingRights = 0
	CastleWhiteKing  CastlingRights = 1 << 0 // K
	CastleWhiteQueen CastlingRights = 1 << 1 // Q
	CastleBlackKing  CastlingRights = 1 << 2 // k
	CastleBlackQueen CastlingRights = 1 << 3 // q
	CastleAll        CastlingRights = CastleWhiteKing | CastleWhiteQueen | CastleBlackKing | CastleBlackQueen
)

// String formats castling rights as in FEN (e.g. "KQkq" or "-").
func (cr CastlingRights) String() string {
	if cr == CastleNone {
		return "-"
	}
	var buf [4]byte
	n := 0
	if cr&CastleWhiteKing != 0 {
		buf[n] = 'K'
		n++
	}
	if cr&CastleWhiteQueen != 0 {
		buf[n] = 'Q'
		n++
	}
	if cr&CastleBlackKing != 0 {
		buf[n] = 'k'
		n++
	}
	if cr&CastleBlackQueen != 0 {
		buf[n] = 'q'
		n++
	}
	return string(buf[:n])
}
