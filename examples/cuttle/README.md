# Cuttle

Race to your point goal in a two-, three- or four-player card game. One
[`cuttle` definition](CuttleGame.ts) runs local play, authoritative rooms,
bots, training and replay. [Follow a private Seven](../../docs/examples/cuttle.md#follow-a-private-seven)
to see how the host verifies a decision without exposing the draw to other seats.

## Quick Start

```bash
# From the repository root
npm run cuttle                            # classic
npm run cuttle -- --variant standard       # or cutthroat or team
```

## Game Rules

**Objective:** Reach your goal with point cards. Kings lower the goal.

### Card Types

**Point Cards (A-10):** Play for points equal to rank (Ace = 1).

**One-Off Effects (discard after use):**

| Card | Effect |
|------|--------|
| A | Destroy ALL point cards (yours too!) |
| 2 | Destroy a permanent OR counter a one-off |
| 3 | Retrieve any card from scrap pile |
| 4 | Opponent discards 2 cards |
| 5 | Draw 2 cards (or discard 1, draw 3 in standard) |
| 6 | Destroy ALL permanents |
| 7 | Draw and immediately play top card |
| 9 | Return a permanent to hand |

**Permanents (stay in play):**

| Card | Effect |
|------|--------|
| 8 | Opponent's hand is revealed |
| J | Steal control of opponent's point card |
| Q | Protects your other cards from targeting |
| K | Reduces your goal (see variants) |

**Scuttling:** Use a higher card from hand to destroy opponent's point card.

## Variants

### Classic (Default)
- Original rules
- 7 draws and must play immediately
- Goal reduction: 21 → 14 → 10 → 7 → 5

### Standard (cuttle.cards)
- 7 reveals top 2, choose 1 to play
- 5 discards 1, draws 3
- Goal reduction: 21 → 14 → 10 → 5 → 0

### Cutthroat (3-Player)
- 54-card deck with 2 Jokers
- Goal reduction: 14 → 9 → 5 → 0
- Jokers can steal royals (J, Q, K)
- A Glasses Eight reveals one selected hand at a time

### Team (4 players)
- Seats 0 and 2 play against 1 and 3. Both partners win when one reaches their goal.
- 54 cards, including two Jokers. Goal reduction: 21 → 14 → 10 → 5 → 0.
- When a Royal is played from hand, an opponent with a Nine can return it.
  Only the host sees everyone eligible to respond.

## Multiplayer

### Start Server
```bash
npm run cuttle:server
```

### Connect Clients
```bash
npm run cuttle:client       # create a room and print its code
npm run cuttle:client -- ws://localhost:8080 --variant team  # create a team room
npm run cuttle:client -- ws://localhost:8080 ROOM-CODE
```

Enter the number beside a move, starting at 1. When a game ends, type
`reset` to vote for a rematch or `quit` to leave. The next deal starts
when every seated player votes. Spectators can watch but cannot vote.

### Web Interface

```bash
node examples/cuttle/web/build.js
python3 -m http.server 8000 --directory examples/cuttle/web
```

Open [localhost:8000](http://localhost:8000) to play against browser bots.
For online play, serve the same files behind a proxy that forwards `/ws`
to the room server on port 8080.

### What other clients can see

Players receive the public board, scrap pile and move history, their own hand
and legal actions, and any hand visible to them under the Glasses Eight rule.
Only the player resolving a Seven receives the privately inspected cards.
Spectators see public state and card counts only. The deck is shuffled
server-side using cryptographic randomness; clients get its count, not its
contents or order. Public plays and rules can still give clues about a hidden
hand.

The server checks each `cuttle:action` (`action`, `menuId`) and `cuttle:ready`
(`menuId`) against the seat bound to the WebSocket. A new decision needs
the current menu, even for a second discard in the same turn.
A disconnected or vacated seat can be taken by the next eligible joiner; a
room code isn't a personal reconnection credential. Use private, passworded
rooms and a trusted TLS endpoint when transport or room access matters.

Run the real WebSocket privacy regression suite with `npm run test:cuttle:privacy`.

### Disabled private CRDT mode

The former encrypted two-way Cuttle CRDT mode is unavailable. The
`cuttle:crdt:host` and `cuttle:crdt:client` npm scripts were removed, and
direct execution of `crdt-client.ts` fails closed before Engine, relay, or E2E
setup. The historical protocol is no longer documented in this repository,
and E2E encryption is not wired into any sync path. Only tests use the snapshot
actions.

## Run a recorded match

From a module next to `CuttleGame.ts`:

```ts
import { simulateMatch } from "hypertoken-monorepo";
import { cuttle } from "./CuttleGame.js";
import { cuttleBot } from "./CuttleMenu.js";

const match = await cuttle.create({ variant: "classic" }, { seed: 42, record: true });
try {
  const result = await simulateMatch(match, {
    agents: { player_0: cuttleBot, player_1: cuttleBot },
    agentSeed: 89, maxDecisions: 300,
  });
  const verified = await cuttle.replay(match.exportRecord());
  try { console.info(result.status, verified.status()); }
  finally { await verified.close(); }
} finally { await match.close(); }
```

## Implementation

| Source | Responsibility |
| --- | --- |
| `CuttleGame.ts` | Typed moves, deal, card effects, scoring, ordered menus, seat and spectator views |
| `CuttleMenu.ts`, `cli.js` | Shared text and move labels, random bot and local terminal host |
| `CuttleTable.ts`, `CuttleRoomServer.ts` | Server shuffle, connection-bound seats, public log, checked commands, rematches and teardown |
| `server.js`, `network-client.js` | Multiplayer terminal entry points |
| `web/cuttle-entry.js`, `web/cuttle-bot.js`, `web/cuttle-web.js` | Local host, heuristic policy and shared local/online renderer |
| `CuttleAEC.ts` | Classic `SessionAEC` policy with 380 features and 500 action slots |
| [`cuttle-mcp.ts`](../../mcp/games/cuttle-mcp.ts) | Classic MCP tools for one human seat against a random bot |

Run `node test/run-all.js --only cuttle` for historical comparisons,
replay, multiplayer and the retained snapshot and encryption tests.
