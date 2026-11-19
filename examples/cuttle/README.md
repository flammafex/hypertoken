# Cuttle

A strategic 2-player combat card game where you race to accumulate 21 points while sabotaging your opponent.

## Quick Start

```bash
# Play in terminal (classic rules)
npm run cuttle

# Play with standard rules (cuttle.cards variant)
node --loader ./test/ts-esm-loader.js examples/cuttle/cli.js --variant standard

# Play 3-player cutthroat mode
node --loader ./test/ts-esm-loader.js examples/cuttle/cli.js --variant cutthroat
```

## Game Rules

**Objective:** Be the first to accumulate 21+ points in point cards.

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
| 9 | Return any card to owner's hand |

**Permanents (stay in play):**
| Card | Effect |
|------|--------|
| 8 | Opponent's hand is revealed |
| J | Steal control of opponent's point card |
| Q | Protects your other cards from targeting |
| K | Reduces goal: 21 → 14 → 10 → 7 → 5 |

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
- First to 14 points wins
- Jokers can steal royals (J, Q, K)

## Multiplayer

### Start Server
```bash
npm run cuttle:server
```

### Connect Clients
```bash
npm run cuttle:client       # create a room and print its code
npm run cuttle:client -- ws://localhost:8080 ROOM-CODE
```

### Web Interface
Open `examples/cuttle/web/index.html` in a browser for the graphical version.

### What other clients can see

Players receive the public board, scrap pile and move history, their own hand
and legal actions, and any hand visible to them under the Glasses Eight rule.
Only the player resolving a Seven receives the privately inspected cards.
Spectators see public state and card counts only. The deck is shuffled
server-side using cryptographic randomness; clients get its count, not its
contents or order. Public plays and rules can still give clues about a hidden
hand.

The server authorizes moves and rematch votes against the seat bound to the
WebSocket. Players cannot register, reset, or write the game state by dispatch.
A disconnected or vacated seat can be taken by the next eligible joiner; a
room code isn't a personal reconnection credential. Use private, passworded
rooms and a trusted TLS endpoint when transport or room access matters.

Run the real WebSocket privacy regression suite with `npm run test:cuttle:privacy`.

### Disabled private CRDT mode

The former encrypted two-way Cuttle CRDT mode is unavailable. The
`cuttle:crdt:host` and `cuttle:crdt:client` npm scripts were removed, and
direct execution of `crdt-client.ts` fails closed before Engine, relay, or E2E
setup. The local CLI, authoritative server/client, and browser modes above are
unaffected. The retained CRDT implementation is non-operational source history
only and offers no compatibility behavior.

## What You'll Learn

- **Space zones:** Cards placed in point area, permanent area, scrap pile
- **Token attachments:** Jacks attach to point cards
- **Game phases:** Main phase, counter phase, resolution
- **AI opponents:** Random strategy (great for RL training baseline)

## Files

```
cuttle/
├── cli.js           # Terminal interface
├── CuttleGame.js    # Core game logic
├── game-actions.js  # Action definitions
├── server.js        # Multiplayer server CLI
├── CuttleRoomServer.js # Connection-bound rooms and recipient-specific state
├── network-client.js # Multiplayer client
└── web/
    ├── index.html   # Web UI
    ├── cuttle-web.js # Web game logic
    └── styles.css   # Styling
```

## Design Note

Cuttle is intentionally a **standalone environment** that does not use the HyperToken engine internally. The full game logic (Space zones, token attachments, phase management) is self-contained in `CuttleGame.ts` for clarity and portability.

`CuttleAEC` implements the same `AECEnvironment` interface as engine-backed games. The `server.js` multiplayer server demonstrates how to build real-time networked play on top of the game layer directly. The former CRDT-backed state replication prototype is disabled and is not an available integration mode.

## Key Patterns

```javascript
import { CuttleGame } from './CuttleGame.js';

// Create game with variant
const game = new CuttleGame({ variant: 'classic' });

// Get valid actions for player
const actions = game.getValidActions(0);

// Execute action
const result = game.action(0, 'point:5');

// Get observation (what player can see)
const obs = game.getObservation(0);
```
