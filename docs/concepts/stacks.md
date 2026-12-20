# Stacks

Use a `Stack` for an ordered deck, draw pile, hand, or discard pile. You can draw, burn, discard, reset, or shuffle it. Use a `Source` for a shoe or draw pool that combines stacks and can apply reshuffle policies. This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](../api/contracts.md#choose-a-surface).

Ordering is represented by stable membership entry identities plus mergeable rank sidecars. A shuffle changes ranks rather than replacing the membership list. This preserves concurrent inserts, draws, placements, and removals as replicas merge. Documents using legacy container ordering must be migrated with `Engine.migrateLegacyContainers()` rather than lazily rewritten by a read.

Shuffle actions accept an optional seed. For a defined game, shuffle a plain
array with [`random.shuffle(items)`](../examples/custom-game.md#managed-randomness)
so the match owns the draw stream. To reproduce player decisions as well,
use [verified replay](deterministic-replay.md).
