# Branching (fork/merge)

For a game built with [`defineGame()`](../examples/custom-game.md#continue-a-match), use `const branch = match.fork()` after the move settles. You can immediately call `await branch.play(player, move)`. The branch starts with its own action log and runs the definition's `install` hook on its own Engine.

`engine.fork()` makes a branch of the game document from its current state. The branch has its own Automerge actor ID. Dispatch moves on the branch to preview a turn, compare strategies, or let an AI look ahead without altering the parent game. If you only need the result of the simulation, discard the branch.

`engine.mergeFrom(fork)` merges document changes. It is an advanced `/engine` operation: `match.engine.mergeFrom(branch.engine)` on a document match. The match API has no merge. The merge doesn't replay the branch's actions or rerun legality checks. If the parent and the branch both drew the same card, for example, the combined state can contain that card in two hands. For a move that should count in the live game, submit the move to the authoritative game and validate it there, rather than merging a simulation.

A branch is not a [save file](../persistence/save-load.md). Saving restores a position; branching lets separate lines of play evolve from it. [Compaction](../persistence/compaction.md) keeps the current state while discarding older document history.
