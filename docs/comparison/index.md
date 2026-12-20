# Comparison

HyperToken is a framework for defining, executing, simulating and verifying games that humans and artificial intelligence can play using the same rules. You define the rules once with `defineGame()`. People, LLM clients and policies each play through their seat's finite legal menu, and the same definition supports simulation and verified replay. The stable 1.0 player interfaces target that menu model; see [framework contracts](../api/contracts.md). CRDT convergence does not make a move legal, so merged peers still need the rules to decide which moves are valid.

Choose based on the authority, play modes and interfaces you need, and on what you want to build yourself.

- [boardgame.io](boardgame-io.md) focuses on turn-based web games.
- [OpenSpiel and PettingZoo](open-spiel-pettingzoo.md) focus on game research and training.
- [Colyseus](colyseus.md) focuses on authoritative multiplayer rooms.

For other needs, see the [comparison table](comparison-table.md). These are trade-offs, not rankings or benchmarks.
