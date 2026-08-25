# Examples

HyperToken ships three runnable examples. They are demonstrations, not a claim
that every game should use the same state model:

| Example | Best introduction | Important boundary |
| --- | --- | --- |
| [Blackjack](blackjack.md) | Engine-backed cards, zones, betting, and agents | The browser implementation is a separate bundled game engine. |
| [Cuttle](cuttle.md) | Standalone rules, hidden information, and layered networking | The serverless demo uses a trusted dealer; it is not a fair-shuffle protocol. |
| [Watershed](watershed.md) | Concurrent CRDT writes with no turns or secrets | Its board is derived from token records, not stored as a canonical grid. |

[Collaborative Canvas](collaborative-canvas.md), [Virtual Tabletop](virtual-tabletop.md),
and [Planning Board](planning-board.md) are design blueprints and recipes only.
They are not shipped examples. [Custom Game](custom-game.md) shows the smallest
source-backed extension pattern.

All three runnable examples use Node.js 18+ and the repository's npm scripts.
Start with `npm install`, then `npm run build` when a compiled CLI is required.
