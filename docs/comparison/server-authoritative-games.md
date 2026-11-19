# Server-authoritative games

A conventional authoritative game server accepts commands, validates them, and
owns the canonical sequence. HyperToken supports this topology through
`AuthoritativeServer` and room servers. Game code still defines valid moves and
what a player is allowed to see; [Cuttle](../examples/cuttle.md) is a concrete example.

Its peer mode makes a different trade-off: the relay transports sync blobs and
does not own game state. That enables offline-first convergence but weakens
central anti-cheat, ordering, and privacy guarantees. Use authoritative rooms
for competitive rules and access to private state; use peer sync for
mergeable collaboration. HyperToken is not a replacement for the operational
ecosystem around a production authoritative game service.
