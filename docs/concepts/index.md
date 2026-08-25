# Concepts

HyperToken models a game as one Automerge-backed document and exposes domain-specific views over that document. The concepts in this section describe the state model, mutation boundary, values, containers, agents, synchronization, and conflict policy.

| Concept | Question answered |
| --- | --- |
| [CRDT State](crdt-state.md) | What is replicated? |
| [Tokens](tokens.md) | How are game entities represented? |
| [Agents](agents.md) | How are players and decision makers represented? |
| [Stacks](stacks.md) and [Spaces](spaces.md) | Which container fits a game object? |
| [Actions](actions.md) | How does state change? |
| [Provenance](provenance.md) | How are merge and split ancestry retained? |
| [Deterministic Replay](deterministic-replay.md) | What does a seed actually guarantee? |
| [Forkable Worlds](forkable-worlds.md) | How are branches created and merged? |
| [Offline-First Sync](offline-first-sync.md) | How do disconnected peers catch up? |
| [Conflict Modeling](conflict-modeling.md) | Which concurrent writes are safe? |
