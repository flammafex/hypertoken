# Colyseus

[Colyseus](https://colyseus.io/) is a multiplayer framework with state schemas, rooms, and a central server. It can be a better starting point when you mainly need authoritative multiplayer infrastructure.

HyperToken starts with card and board game logic, with optional networking. Its authoritative server classes cover some room and dispatch use cases; Cuttle demonstrates per-player state projection. Its relay-assisted peer mode allows offline edits and merges, but cannot enforce a single legal move order or hide information included in a shared document. Choose based on the authority your game needs, not just the way it stores state.
