# Comparison table

| Need | HyperToken | Alternative |
| --- | --- | --- |
| Card or board game rules and pieces in TypeScript | Tokens, decks, zones, and actions; write the players' UI | [boardgame.io](boardgame-io.md) for web-first turn-based games |
| LLM play | MCP tools for Blackjack and Cuttle; write adapters for other games | An MCP adapter for your existing engine |
| RL research and benchmarks | Gym/PettingZoo-style interfaces and Python access to six turn-based examples | [OpenSpiel or PettingZoo](open-spiel-pettingzoo.md) for existing benchmarks and native APIs |
| Save, replay, and branch game state | Automerge saves and branches; replay needs a recorded sequence and controlled inputs | Automerge/Yjs directly for generic documents |
| Offline mergeable collaboration | Relay-assisted sync; design for concurrent updates | Yjs/Automerge or a purpose-built editor |
| Strict competitive authority | Use authoritative server mode, with deployment work | Conventional authoritative server or Colyseus |
| Rendering, physics, audio, tooling | Not provided | Unity, Godot, Unreal |
| Economic finality or public settlement | Not provided | Blockchain/ledger infrastructure |
| Ready-to-use tabletop product | Not provided | Roll20/Tabletop Simulator |
| Hidden information in peer mode | Requires explicit design; not default | Trusted server or audited privacy protocol |
| High-frequency simulation | Usually a poor fit; bound document writes | Conventional game/network engine |

The table is a decision aid, not a benchmark. HyperToken complements these
systems in some architectures and replaces none of them wholesale.
