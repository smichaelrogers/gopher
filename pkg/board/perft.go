package board

// Perft ("Performance Test") counts all leaf nodes at a given depth.
// Comparing Perft counts against known exact values for benchmark positions
// (Startpos, Kiwipete, etc.) is the gold-standard verification for chess
// move generators, castling, en passant, promotions, and pins.
func (p *Position) Perft(depth int) uint64 {
	if depth == 0 {
		return 1
	}
	var ml MoveList
	p.GeneratePseudoLegal(&ml, false)

	us := p.SideToMove
	them := us.Opponent()
	var nodes uint64

	for i := 0; i < ml.Count; i++ {
		m := ml.Moves[i]
		undo := p.MakeMove(m)
		if !p.IsSquareAttacked(p.KingSq[us], them) {
			if depth == 1 {
				nodes++
			} else {
				nodes += p.Perft(depth - 1)
			}
		}
		p.UnmakeMove(m, undo)
	}
	return nodes
}

// PerftDivide returns the Perft node count broken down by each root legal move.
// This is invaluable for debugging move-generation discrepancies.
func (p *Position) PerftDivide(depth int) map[string]uint64 {
	result := make(map[string]uint64)
	var ml MoveList
	p.GenerateLegal(&ml)

	for i := 0; i < ml.Count; i++ {
		m := ml.Moves[i]
		undo := p.MakeMove(m)
		if depth <= 1 {
			result[m.UCI()] = 1
		} else {
			result[m.UCI()] = p.Perft(depth - 1)
		}
		p.UnmakeMove(m, undo)
	}
	return result
}
