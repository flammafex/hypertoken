# Compaction

For a defined game, `await match.whenIdle()` and then call `match.compact()`.
It preserves the current position, random cursor and valid replay record.
The underlying `engine.compact()` creates a fresh Automerge document from the current state.
This bounds document growth by discarding CRDT change history and clears the
Engine's undo history/checkpoints.

`engine.compact()` throws and changes nothing while the Engine is closed, a
public dispatch is in flight, an attached Rule Engine has queued or running
jobs, or a network or sync is attached. `match.compact()` also throws while the
match is closed or still resolving a move or its rules, so call
`await match.whenIdle()` first. Disconnect first,
choose an agreed game-phase or epoch boundary, and compact all replicas at the
same boundary. A compacted document cannot merge with pre-compaction
documents, so independently compacting peers at different points can prevent
the expected merge. Plan a coordinated migration or snapshot handoff before
using it in a multiplayer system.

Compaction is not a backup. Save a recoverable copy before compacting and keep
operational backups of the resulting document.
