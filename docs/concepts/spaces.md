# Spaces

Use a `Space` for a board or table divided into named zones. A placement puts a token in a zone with properties such as position and whether it is face up. You can move or flip a piece, lock a zone, or clear it. This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](../api/contracts.md#choose-a-surface).

Zones and their placements live in the same Chronicle as stacks and game state. Stable placement identities and per-zone rank sidecars let concurrent changes merge without replacing an entire zone list. Locks are state, so a peer must receive the lock change before it can observe that constraint; a CRDT does not provide an external mutex.

Use a `Space` for boards, tableaus, hands laid out in positions, and named play areas. Use a `Stack` when ordered membership and draw semantics are the main requirement.
