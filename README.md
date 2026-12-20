# 🧩 HyperToken

HyperToken is a framework for defining, executing, simulating and verifying games that humans and artificial intelligence can play using the same rules.

Define the game once. Change who plays it, where it runs, and how it is observed without changing what the game means.

Write your rules in TypeScript or JavaScript. Use the same definition in a terminal or browser, expose a seat to a language model over MCP, or train a policy with the TypeScript environments or Python bridge.

## Quick start

With Node.js 20 or newer, run these commands in a checkout:

```bash
npm install
npm run build
```

For a separate project, [install the local package](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/quick-start.md#user-content-install-in-a-separate-project).
To play an existing game from the checkout, run `npm run blackjack`.

### Define a game and play a move

Save this as `draw.mjs` at the repository root or in the project where you installed HyperToken.

```js
// draw.mjs
import { defineGame } from "hypertoken-monorepo";

const game = defineGame({
  id: "draw",
  setup: (_, { random }) => ({
    deck: random.shuffle(["Ace of spades", "King of hearts"]),
    table: [],
  }),
  moves: {
    draw: {
      validate: ({ state }) => state.deck.length > 0,
      apply: ({ state }) => ({
        deck: state.deck.slice(1),
        table: [...state.table, state.deck[0]],
      }),
    },
  },
});

const match = await game.create(undefined, { seed: 42 });
await match.play("Ada", { type: "draw" });
console.log(`Dealt: ${match.state.table[0]}`);
await match.close();
```

Run `node draw.mjs`. With seed `42` it prints `Dealt: King of hearts`.
`defineGame()` describes the rules. Each `game.create()` starts an independent
match. `apply` returns the complete next position as [plain JSON data](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md#user-content-game-data).

### Build your game

New here? Read [How HyperToken works](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/concepts/index.md) for the model
in eight short steps, or jump straight to the [quick start](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/quick-start.md#user-content-build-a-game).

| Goal | Start here |
| --- | --- |
| Give a human and a bot a turn, then verify the result | [One-file quick start](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/quick-start.md#user-content-build-a-game) |
| Define typed moves, validation and automatic rules | [Custom game tutorial](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md) |
| Model cards, decks and zones with plain data | [Experimental modeling helpers](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/model.md) |
| Keep hidden cards private | [Player sessions](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md#user-content-player-sessions) and [tests](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/testing-games.md) |
| Explore a branch or continue a save | [`fork`, `restore` and `resume`](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md#user-content-continue-a-match) |
| Compare strategies across seeded games | [`simulateMatch` and `simulateBatch`](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md#user-content-simulate-a-match) |
| Run in memory | [Training environments](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/ai/rl-environments.md#user-content-train-in-memory) use memory by default. For simulations, set [`backend: "memory"`](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/game-api.md#user-content-choose-a-backend). |
| Inspect an unexpected decision | [Recording and verified replay](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/concepts/deterministic-replay.md) |
| Look up a method or update existing code | [Game API](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/game-api.md) · [1.0 contracts](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/contracts.md) · [Migration guide](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/migration.md) |

## Three ways to play

Use [player adapters](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/custom-game.md#user-content-player-adapters) to mix a human, an LLM, and an RL policy in one match. `createHumanAdapter`, `createMcpAdapter`, and `createRLAdapter` each take one session and submit choices through the same game rules.

1. **Human:** Play Blackjack, Cuttle, or Poker in a terminal or browser. Coup and Liar’s Dice also have browser examples.
2. **LLM:** Run `npm run mcp` as a local stdio server. An [MCP client](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/ai/mcp.md) can play Blackjack or Cuttle by calling tools for moves and reading text descriptions of the game.
3. **RL:** Train on [Gym- and PettingZoo-style environments](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/ai/rl-environments.md) in TypeScript, or start `npm run bridge -- --env hanabi` and connect from [Python](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/ai/python-bridge.md). A trained policy can be [exported to ONNX](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/ai/onnx-export.md) for inference in TypeScript.

| Example | What you can try |
| --- | --- |
| [Blackjack](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/blackjack.md) | Play in a terminal, browser or MCP client, carry the shoe and bankroll across rounds, or train with `SessionGym` or `SessionAEC` |
| [Cuttle](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/cuttle.md) | Play in the terminal, browser or authoritative rooms, [replay a private Seven](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/cuttle.md#user-content-follow-a-private-seven), or use MCP, AEC and simulation |
| [Poker](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/poker.md) | Play heads-up Hold’em in the terminal or browser, replay a short all-in call, or train on net chip rewards |
| [Hanabi](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/hanabi.md) | Follow a hint through a draw, train a cooperative AEC policy, or simulate and replay a team game |
| [Coup](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/coup.md) | Play Ouster in the browser, answer a claim from an MCP or RL seat, or simulate and replay a private exchange |
| [Liar’s Dice](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/liars-dice.md) | One `defineGame()` for browser play, bots, MCP and RL seats, AEC, simulation and replay |
| [Prisoner’s Dilemma](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/prisoners-dilemma.md) | Replay a sealed choice, train both seats with `SessionParallel`, or run a seeded `npm run pd:tournament` |

## Advanced: state, sync & multiplayer

The [package guide](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/index.md) lists the supported imports. Use `hypertoken-monorepo/engine` for `Engine`, `Token`, `Stack`, `Space`, and `Chronicle`, `/storage` for in-memory saves, and `/network` for sync and servers. Browser apps can import the self-contained [game module](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/browser/index.md) from `hypertoken-monorepo/browser`.

Document matches, the default, keep their state in an [Automerge document](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/concepts/crdt-state.md). This supports [save and resume](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/persistence/index.md), [branching](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/concepts/forkable-worlds.md) for what-if analysis or AI lookahead, and optional [relay-assisted peer sync](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/networking/peer-sync.md). Recorded matches keep their decision prefix across saves and forks.

CRDT merge makes replicas converge; it does not make the result legal. For competitive moves or hidden information, use an [authoritative server](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/networking/authoritative-server.md) that validates moves and sends each player only what they can see.

## Documentation

[Home](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/index.md) · [Quick start](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/quick-start.md) · [How HyperToken works](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/concepts/index.md) · [1.0 contracts](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/api/contracts.md) · [Examples](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/examples/index.md) · [Architecture](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/architecture/index.md) · [Security](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/security/index.md)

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

See the [testing guide](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/TESTING.md) for the seeded conformance checks
and the [benchmark guide](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/test/BENCHMARKS.md) for comparisons between revisions.

```bash
npm run test:quick
npm run test:unit
npm run test
npm run test:package -- --node-only
CHROME_BIN=chromium npm run release:check
```

Set `CHROME_BIN` to your Chrome or Chromium executable. Release checks
require the installed package to pass in Node and real Chrome with IndexedDB.
The local `--node-only` smoke check runs the browser module in Node.

## License

HyperToken is licensed under the [Apache License 2.0](https://git.carpocratian.org/sibyl/hypertoken/src/branch/main/docs/license.md). Copyright © 2025 The Carpocratian Church of Commonality and Equality, Inc.

---

## 👥 Credits

Stacks and cards are a nod to HyperCard, the original inspiration.

**Created by Marcellina II (she/her)**

Also inspired by Martin Kleppmann’s work on CRDTs and Rich Hickey’s philosophy on state and time.
