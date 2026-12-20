# Design guidance

HyperToken is a framework for defining, executing, simulating and verifying games that humans and artificial intelligence can play using the same rules. Its stable 1.0 player interfaces target a finite, ordered menu of legal commands for each seat (see [framework contracts](../api/contracts.md)). A shared document that converges across peers does not make a move legal, so decide who validates each move before you design the state.

Start with the pieces, legal moves, and what each player can see. If you plan
to share state across peers, also decide who can make changes and what should
happen when two players act concurrently.

With [`defineGame()`](../examples/custom-game.md), store plain data in the
position. Use moves to express player choices, rules for required effects
and observations to derive what each seat sees. [Test those views](../testing-games.md)
before connecting a client.

For direct [Engine](../api/engine-api.md) use, choose immutable tokens for
entities, `Stack`/`Source` for ordered collections, `Space` for zones and
placements, and `game:setState` for game-specific keys. Submit changes
through `engine.dispatch()`.

The following pages cover common domains and include cases where a central
authority or a different tool is the better choice.
