# Comparison table

| Need | HyperToken | Strong alternative |
| --- | --- | --- |
| CRDT game entities and replay | Strong fit | Automerge/Yjs directly for generic documents |
| Offline mergeable collaboration | Strong fit when conflicts are modeled | Yjs/Automerge or a purpose-built editor |
| Strict competitive authority | Use authoritative server mode, with deployment work | Conventional authoritative server or Colyseus |
| Rendering, physics, audio, tooling | Not provided | Unity, Godot, Unreal |
| Economic finality or public settlement | Not provided | Blockchain/ledger infrastructure |
| Ready-to-use tabletop product | Not provided | Roll20/Tabletop Simulator |
| Hidden information in peer mode | Requires explicit design; not default | Trusted server or audited privacy protocol |
| High-frequency simulation | Usually a poor fit; bound document writes | Conventional game/network engine |

The table is a decision aid, not a benchmark. HyperToken complements these
systems in some architectures and replaces none of them wholesale.
