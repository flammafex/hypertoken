# 🧩 HyperToken

HyperToken is a **TypeScript toolkit for card and board games that humans, LLMs, and reinforcement-learning agents can all play**. Define your rules once with tokens, stacks (decks or piles), spaces (boards or zones), and actions. Then write a terminal or browser UI, expose moves to a language model over MCP, or wrap the game for training with Gym- and PettingZoo-style interfaces and a Python bridge.

Stacks and cards are a nod to HyperCard, the original inspiration. You write games in TypeScript or JavaScript; HyperToken does not include a visual editor or renderer.

## Quick start

From a checkout with Node.js 18 or newer:

```bash
npm install
npm run build
npm run blackjack
```

### A 30-second example

After building, save this as `draw.mjs` at the repository root and run `node draw.mjs`. It shuffles two cards with a fixed seed and deals one onto the table.

```js
import { Chronicle, Engine, Stack, Token } from "./dist/core/index.js";

const session = new Chronicle();
const deck = new Stack(session, [
  new Token({ id: "ace-spades", label: "Ace of spades" }),
  new Token({ id: "king-hearts", label: "King of hearts" }),
]);
const engine = new Engine({ stack: deck });

await engine.dispatch("space:createZone", { name: "table" });
await engine.dispatch("stack:shuffle", { seed: 42 });
const [card] = await engine.dispatch("stack:draw", { count: 1 });
await engine.dispatch("space:place", { zone: "table", card });
console.log(`Dealt: ${card.label}`);
```

To write a game, use [`defineGame()`](docs/examples/custom-game.md) from the package root. Define setup, typed moves, legality checks, and automatic rules once. Each `await game.create(options)` starts an independent match. `await match.playChecked(player, move)` resolves the move and its rules together, so a rejected move leaves the position intact.

Try a move on `match.fork()` or [continue from a snapshot](docs/examples/custom-game.md#continue-a-match) with `game.restore(match.snapshot())`. Both retain the position and its [managed random stream](docs/examples/custom-game.md#managed-randomness). Use `game.create(options, { seed: 42 })` to reproduce draws from the start.

To replay decisions rather than load a position, start with `{ record: true }` and pass the [exported JSON record](docs/concepts/deterministic-replay.md) to `game.replay()`. Replay reports the first step that no longer matches. Use [`game.debugReplay(record)`](docs/concepts/deterministic-replay.md#step-through-a-record) to inspect a player's options before that move or fork a different outcome.

For hidden information, define [player observations](docs/examples/custom-game.md#player-observations). `match.observe(player)` returns that player's view, public game status, and legal moves. Give a UI or bot a [player session](docs/examples/custom-game.md#player-sessions) with `match.forPlayer("Ada")`.

To [simulate a match](docs/examples/custom-game.md#simulate-a-match), call `await simulateMatch(match, { agents, maxDecisions: 100 })`. Each agent chooses from its own seat's legal moves. Pass a fork to try a strategy without advancing the live game.

Use [`simulateBatch()`](docs/examples/custom-game.md#simulate-a-batch) to compare strategies across seeded matches, count wins and draws, and rerun an individual case by index.

## Three ways to play

Use [player adapters](docs/examples/custom-game.md#player-adapters) to mix a human, an LLM, and an RL policy in one match. `createHumanAdapter`, `createMcpAdapter`, and `createRLAdapter` each take one session and submit choices through the same game rules.

1. **Human:** Play Blackjack, Cuttle, or Poker in a terminal. Blackjack and Cuttle also have browser examples.
2. **LLM:** Run `npm run mcp` as a local stdio server. An [MCP client](docs/ai/mcp.md) can play Blackjack or Cuttle by calling tools for moves and reading text descriptions of the game.
3. **RL:** Train on [Gym- and PettingZoo-style environments](docs/ai/rl-environments.md) in TypeScript, or start `npm run bridge -- --env hanabi` and connect from [Python](docs/ai/python-bridge.md). A trained policy can be [exported to ONNX](docs/ai/onnx-export.md) for inference in TypeScript.

| Example | What you can try |
| --- | --- |
| [Blackjack](docs/examples/blackjack.md) | `npm run blackjack`, browser, MCP, Gym, or AEC |
| [Cuttle](docs/examples/cuttle.md) | `npm run cuttle`, browser, authoritative multiplayer, MCP, or AEC |
| [Poker](docs/examples/poker.md) | `npm run poker` for heads-up Hold’em, or AEC |
| [Hanabi](docs/examples/hanabi.md) | Cooperative card play in AEC |
| [Coup](docs/examples/coup.md) | Bluffing and challenges in AEC |
| [Liar’s Dice](docs/examples/liars-dice.md) | Bids about hidden dice in AEC |
| [Prisoner’s Dilemma](docs/examples/prisoners-dilemma.md) | `npm run prisoners-dilemma`, `npm run pd:tournament`, or simultaneous RL in TypeScript |

## Advanced: state, sync & multiplayer

Engine-backed games keep their state in an [Automerge document](docs/concepts/crdt-state.md). This supports [save and resume](docs/persistence/index.md), [branching](docs/concepts/forkable-worlds.md) for what-if analysis or AI lookahead, and optional [relay-assisted peer sync](docs/networking/peer-sync.md). Recorded matches keep their decision prefix across saves and forks.

CRDT merge makes replicas converge; it does not make the result legal. For competitive moves or hidden information, use an [authoritative server](docs/networking/authoritative-server.md) that validates moves and sends each player only what they can see.

## Documentation

[Home](docs/index.md) · [Quick start](docs/quick-start.md) · [Concepts](docs/concepts/index.md) · [Examples](docs/examples/index.md) · [Architecture](docs/architecture/index.md) · [Action reference](docs/action-reference/index.md) · [Security](docs/security/index.md)

### Build the documentation locally

```bash
python3 -m pip install -r requirements-docs.txt
python3 -m mkdocs serve
python3 -m mkdocs build --strict
```

## Docker

```bash
docker build -t hypertoken:latest .
docker compose up relay
```

## Testing

See the [testing guide](docs/TESTING.md).

```bash
npm run test:quick
npm run test:unit
npm run test
```

## License

HyperToken is licensed under the [Apache License 2.0](docs/license.md). Copyright © 2025 The Carpocratian Church of Commonality and Equality, Inc.

---

## 👥 Credits

**Created by Marcellina II (she/her)**

Also inspired by Martin Kleppmann’s work on CRDTs and Rich Hickey’s philosophy on state and time.
