# Modeling turns

In a [defined game](../examples/custom-game.md#player-observations), keep
the phase and pending decisions in the position. List eligible seats in
`status.activePlayers` in the order a simulation should choose them.
Use `observations.privateTurns: true` when that list would give away a
hidden card. For network play, bind commands to the displayed menu:
[Cuttle](../examples/cuttle.md#authoritative-rooms) can require two
different discard decisions on the same turn.

For lower-level Engine games, represent phase, current player, turn number,
and terminal result explicitly.
The built-in GameLoop actions include `game:loopStart`, `game:setActiveAgent`,
`game:nextTurn`, `game:setPhase`, and `game:loopStop`. Domain actions should
check phase and actor before writing.

CRDT convergence is not turn arbitration. Two offline peers may both observe
the same turn and act. Decide whether both actions are valid, one is rejected
by an authority, or a conflict state is recorded. A server-authoritative room
serializes dispatches; a peer game needs commutative actions or explicit
conflict handling.

Prefer HyperToken when replay and offline continuation matter. Prefer a central
authority when a single exact sequence, hidden referee state, or competitive
fairness is non-negotiable.
