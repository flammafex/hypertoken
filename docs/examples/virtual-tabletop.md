# Virtual Tabletop blueprint

This is a design recipe, not a shipped example. Start with the rules: which
moves are legal, whose turn it is, and what each seat can see. For structured
turn games, express those rules with [`defineGame()`](custom-game.md) and let
each seat play through its view and menu of legal moves.

## Rules to decide first

Define ownership, visibility, legal zones, turn/phase transitions, and whether
an object can be edited by more than one player. A face-down placement is a UI
state, not automatically private: peers may still receive the underlying CRDT
data. Hidden hands require a deliberate projection or encryption design.

Read `match.status()` on the host and submit player commands through
`session.play(move)`. Give each seat only its own player session.

## Optional advanced modeling

For an advanced shared-document tabletop, you can map decks to `Stack`/`Source`,
board areas to `Space` zones, and characters and pieces to immutable `Token`s.
Attachments and provenance can represent equipment, counters, and transformed
pieces. Use validated `engine.dispatch()` actions and `game:setState` for
game-specific state. These are `/engine` APIs, so the game depends on the
document backend. The experimental plain-data alternative is
[`/model`](../api/model.md). Keep derived board views rebuildable. For
concurrent movement, preserve contested placements or declare an explicit
deterministic winner; for turn games, add stale-turn guards and choose an
authority for resolution.

## When to use it

HyperToken fits replayable, token-centric tabletop rules and offline-friendly
play. A server-authoritative room can own the Engine when strict ordering is
more important than peer autonomy. It is not a replacement for a renderer,
voice/presence service, physics engine, or a secure referee. Avoid it for games
whose central difficulty is high-frequency simulation or confidential state
with no workable projection boundary.
