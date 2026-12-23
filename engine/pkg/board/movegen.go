package board

// Direction offsets in (deltaFile, deltaRank) pairs for readable, bounds-safe
// move generation on the 8x8 array.
type dir struct {
	df, dr int
}

var (
	knightOffsets = [8]dir{
		{-2, -1}, {-2, 1}, {-1, -2}, {-1, 2},
		{1, -2}, {1, 2}, {2, -1}, {2, 1},
	}
	kingOffsets = [8]dir{
		{-1, -1}, {-1, 0}, {-1, 1},
		{0, -1}, {0, 1},
		{1, -1}, {1, 0}, {1, 1},
	}
	bishopDirs = [4]dir{
		{-1, -1}, {-1, 1}, {1, -1}, {1, 1},
	}
	rookDirs = [4]dir{
		{-1, 0}, {1, 0}, {0, -1}, {0, 1},
	}
	queenDirs = [8]dir{
		{-1, -1}, {-1, 1}, {1, -1}, {1, 1},
		{-1, 0}, {1, 0}, {0, -1}, {0, 1},
	}
	promoPieces = [4]PieceType{Queen, Rook, Bishop, Knight}
)

// IsSquareAttacked reports whether square sq is attacked by any piece of color byColor.
// Rather than generating all opponent moves, we look outward from sq along each
// attack pattern (knights, pawns, kings, diagonals, orthogonals).
func (p *Position) IsSquareAttacked(sq Square, byColor Color) bool {
	f := sq.File()
	r := sq.Rank()

	// 1. Pawn attacks: a White pawn attacks sq from (r-1, f±1); a Black pawn from (r+1, f±1).
	enemyPawn := MakePiece(byColor, Pawn)
	pawnRank := r - 1
	if byColor == Black {
		pawnRank = r + 1
	}
	if pawnRank >= 0 && pawnRank < 8 {
		if f > 0 && p.Squares[NewSquare(f-1, pawnRank)] == enemyPawn {
			return true
		}
		if f < 7 && p.Squares[NewSquare(f+1, pawnRank)] == enemyPawn {
			return true
		}
	}

	// 2. Knight attacks.
	enemyKnight := MakePiece(byColor, Knight)
	for _, d := range knightOffsets {
		nf, nr := f+d.df, r+d.dr
		if nf >= 0 && nf < 8 && nr >= 0 && nr < 8 {
			if p.Squares[NewSquare(nf, nr)] == enemyKnight {
				return true
			}
		}
	}

	// 3. King attacks.
	enemyKing := MakePiece(byColor, King)
	for _, d := range kingOffsets {
		nf, nr := f+d.df, r+d.dr
		if nf >= 0 && nf < 8 && nr >= 0 && nr < 8 {
			if p.Squares[NewSquare(nf, nr)] == enemyKing {
				return true
			}
		}
	}

	// 4. Diagonal rays (Bishops and Queens).
	enemyBishop := MakePiece(byColor, Bishop)
	enemyQueen := MakePiece(byColor, Queen)
	for _, d := range bishopDirs {
		nf, nr := f+d.df, r+d.dr
		for nf >= 0 && nf < 8 && nr >= 0 && nr < 8 {
			piece := p.Squares[NewSquare(nf, nr)]
			if piece != Empty {
				if piece == enemyBishop || piece == enemyQueen {
					return true
				}
				break
			}
			nf += d.df
			nr += d.dr
		}
	}

	// 5. Orthogonal rays (Rooks and Queens).
	enemyRook := MakePiece(byColor, Rook)
	for _, d := range rookDirs {
		nf, nr := f+d.df, r+d.dr
		for nf >= 0 && nf < 8 && nr >= 0 && nr < 8 {
			piece := p.Squares[NewSquare(nf, nr)]
			if piece != Empty {
				if piece == enemyRook || piece == enemyQueen {
					return true
				}
				break
			}
			nf += d.df
			nr += d.dr
		}
	}

	return false
}

// InCheck reports whether the given side's king is currently in check.
func (p *Position) InCheck(c Color) bool {
	kingSq := p.KingSq[c]
	if !kingSq.IsValid() {
		return false
	}
	return p.IsSquareAttacked(kingSq, c.Opponent())
}

// GenerateLegal populates ml with all strictly legal moves for the side to move.
// It first generates pseudo-legal moves and filters out any that leave the
// mover's own king in check.
func (p *Position) GenerateLegal(ml *MoveList) {
	var pseudo MoveList
	p.GeneratePseudoLegal(&pseudo, false)

	us := p.SideToMove
	them := us.Opponent()
	ml.Count = 0

	for i := 0; i < pseudo.Count; i++ {
		m := pseudo.Moves[i]
		undo := p.MakeMove(m)
		if !p.IsSquareAttacked(p.KingSq[us], them) {
			ml.Add(m)
		}
		p.UnmakeMove(m, undo)
	}
}

// GenerateTactical populates ml with pseudo-legal captures and promotions.
// Used by quiescence search to resolve tactical sequences at the horizon.
func (p *Position) GenerateTactical(ml *MoveList) {
	p.GeneratePseudoLegal(ml, true)
}

// GeneratePseudoLegal populates ml with all pseudo-legal moves (or only captures
// and promotions when tacticalOnly is true). Pseudo-legal moves obey all piece
// movement rules and castling path checks, except they may leave the mover's
// own king in check (which is validated on MakeMove).
func (p *Position) GeneratePseudoLegal(ml *MoveList, tacticalOnly bool) {
	ml.Count = 0
	us := p.SideToMove
	them := us.Opponent()

	for sq := Square(0); sq < 64; sq++ {
		piece := p.Squares[sq]
		if piece == Empty || piece.Color() != us {
			continue
		}

		switch piece.Type() {
		case Pawn:
			p.genPawnMoves(sq, us, them, ml, tacticalOnly)
		case Knight:
			p.genStepMoves(sq, us, knightOffsets[:], ml, tacticalOnly)
		case Bishop:
			p.genSlideMoves(sq, us, bishopDirs[:], ml, tacticalOnly)
		case Rook:
			p.genSlideMoves(sq, us, rookDirs[:], ml, tacticalOnly)
		case Queen:
			p.genSlideMoves(sq, us, queenDirs[:], ml, tacticalOnly)
		case King:
			p.genStepMoves(sq, us, kingOffsets[:], ml, tacticalOnly)
			if !tacticalOnly {
				p.genCastlingMoves(us, them, ml)
			}
		}
	}
}

func (p *Position) genPawnMoves(sq Square, us, them Color, ml *MoveList, tacticalOnly bool) {
	f := sq.File()
	r := sq.Rank()

	forward := 1
	startRank := 1
	promoRank := 6
	if us == Black {
		forward = -1
		startRank = 6
		promoRank = 1
	}

	nextRank := r + forward
	isPromo := r == promoRank

	// 1. Forward pushes (included if quiet moves are requested, OR if promoting).
	if !tacticalOnly || isPromo {
		oneStep := NewSquare(f, nextRank)
		if p.Squares[oneStep] == Empty {
			if isPromo {
				for _, pt := range promoPieces {
					ml.Add(NewMove(sq, oneStep, pt, FlagPromotion))
				}
			} else {
				ml.Add(NewMove(sq, oneStep, NoPieceType, FlagQuiet))
				// Double push from starting rank.
				if !tacticalOnly && r == startRank {
					twoStep := NewSquare(f, r+2*forward)
					if p.Squares[twoStep] == Empty {
						ml.Add(NewMove(sq, twoStep, NoPieceType, FlagDoublePush))
					}
				}
			}
		}
	}

	// 2. Diagonal captures (and en passant).
	for _, df := range [2]int{-1, 1} {
		nf := f + df
		if nf < 0 || nf > 7 {
			continue
		}
		targetSq := NewSquare(nf, nextRank)
		targetPiece := p.Squares[targetSq]

		if targetPiece != Empty && targetPiece.Color() == them {
			if isPromo {
				for _, pt := range promoPieces {
					ml.Add(NewMove(sq, targetSq, pt, FlagPromoCapture))
				}
			} else {
				ml.Add(NewMove(sq, targetSq, NoPieceType, FlagCapture))
			}
		} else if targetSq == p.EnPassant {
			ml.Add(NewMove(sq, targetSq, NoPieceType, FlagEnPassant))
		}
	}
}

func (p *Position) genStepMoves(sq Square, us Color, offsets []dir, ml *MoveList, tacticalOnly bool) {
	f := sq.File()
	r := sq.Rank()

	for _, d := range offsets {
		nf, nr := f+d.df, r+d.dr
		if nf < 0 || nf > 7 || nr < 0 || nr > 7 {
			continue
		}
		targetSq := NewSquare(nf, nr)
		target := p.Squares[targetSq]
		if target == Empty {
			if !tacticalOnly {
				ml.Add(NewMove(sq, targetSq, NoPieceType, FlagQuiet))
			}
		} else if target.Color() != us {
			ml.Add(NewMove(sq, targetSq, NoPieceType, FlagCapture))
		}
	}
}

func (p *Position) genSlideMoves(sq Square, us Color, dirs []dir, ml *MoveList, tacticalOnly bool) {
	f := sq.File()
	r := sq.Rank()

	for _, d := range dirs {
		nf, nr := f+d.df, r+d.dr
		for nf >= 0 && nf < 8 && nr >= 0 && nr < 8 {
			targetSq := NewSquare(nf, nr)
			target := p.Squares[targetSq]
			if target == Empty {
				if !tacticalOnly {
					ml.Add(NewMove(sq, targetSq, NoPieceType, FlagQuiet))
				}
			} else {
				if target.Color() != us {
					ml.Add(NewMove(sq, targetSq, NoPieceType, FlagCapture))
				}
				break // Blocked by any piece
			}
			nf += d.df
			nr += d.dr
		}
	}
}

func (p *Position) genCastlingMoves(us, them Color, ml *MoveList) {
	if us == White {
		// Cannot castle out of check.
		if p.Castling&(CastleWhiteKing|CastleWhiteQueen) == 0 || p.IsSquareAttacked(E1, them) {
			return
		}
		// White kingside (e1 -> g1): f1 and g1 must be empty and unattacked.
		if p.Castling&CastleWhiteKing != 0 &&
			p.Squares[F1] == Empty && p.Squares[G1] == Empty &&
			!p.IsSquareAttacked(F1, them) && !p.IsSquareAttacked(G1, them) {
			ml.Add(NewMove(E1, G1, NoPieceType, FlagKingCastle))
		}
		// White queenside (e1 -> c1): b1, c1, d1 empty; c1 and d1 unattacked.
		if p.Castling&CastleWhiteQueen != 0 &&
			p.Squares[B1] == Empty && p.Squares[C1] == Empty && p.Squares[D1] == Empty &&
			!p.IsSquareAttacked(D1, them) && !p.IsSquareAttacked(C1, them) {
			ml.Add(NewMove(E1, C1, NoPieceType, FlagQueenCastle))
		}
	} else {
		if p.Castling&(CastleBlackKing|CastleBlackQueen) == 0 || p.IsSquareAttacked(E8, them) {
			return
		}
		// Black kingside (e8 -> g8): f8 and g8 empty and unattacked.
		if p.Castling&CastleBlackKing != 0 &&
			p.Squares[F8] == Empty && p.Squares[G8] == Empty &&
			!p.IsSquareAttacked(F8, them) && !p.IsSquareAttacked(G8, them) {
			ml.Add(NewMove(E8, G8, NoPieceType, FlagKingCastle))
		}
		// Black queenside (e8 -> c8): b8, c8, d8 empty; c8 and d8 unattacked.
		if p.Castling&CastleBlackQueen != 0 &&
			p.Squares[B8] == Empty && p.Squares[C8] == Empty && p.Squares[D8] == Empty &&
			!p.IsSquareAttacked(D8, them) && !p.IsSquareAttacked(C8, them) {
			ml.Add(NewMove(E8, C8, NoPieceType, FlagQueenCastle))
		}
	}
}
