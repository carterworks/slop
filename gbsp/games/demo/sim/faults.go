package sim

// TearNextState makes the next state.json write land half-written, in place, with no rename.
func (g *Game) TearNextState() { g.tearState = true }

// CrashDuringNextSave makes the game die once the next save's sidecar is written and
// half of its save.dat is: from then on nothing changes.
func (g *Game) CrashDuringNextSave() { g.crashSave = true }

// Close stops the game: its files stay as they are and nothing writes again.
func (g *Game) Close() { g.closed = true }
