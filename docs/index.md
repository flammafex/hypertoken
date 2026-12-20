# HyperToken

HyperToken is a framework for defining, executing, simulating and verifying games that humans and artificial intelligence can play using the same rules.

Define the game once. Change who plays it, where it runs, and how it is
observed without changing what the game means.

Use `defineGame()` in TypeScript or JavaScript to describe the starting
position, legal moves and rules. Give each player a session that shows only
what their seat can see.

**New here?** Read [How HyperToken works](concepts/index.md) for the model in
eight short steps, or jump straight to the [quick start](quick-start.md).

## Build a game

Start with the [one-file quick start](quick-start.md). Choose a move from a
human player's menu, let a bot finish the match and replay both decisions.
You can run the same file in [a browser](browser/index.md#run-the-quick-start-in-a-browser).

| I want to… | Guide |
| --- | --- |
| Define legal moves and score a turn | [Write a TypeScript game](examples/custom-game.md#define-and-play) |
| Give each seat a different view of the same match | [Private hands](examples/custom-game.md#player-observations) and [player adapters](examples/custom-game.md#player-adapters) |
| Collect choices before revealing any of them | [Prisoner’s Dilemma](examples/prisoners-dilemma.md#follow-a-sealed-choice) and [parallel training](ai/rl-environments.md#host-simultaneous-rounds) |
| Carry a bankroll across rounds or reset it for training | [Blackjack](examples/blackjack.md#carry-a-bankroll-across-rounds) and [single-policy training](ai/rl-environments.md#host-one-policy) |
| Keep hands and response choices private in a multiplayer room | [Cuttle](examples/cuttle.md#follow-a-private-seven) and [authoritative servers](networking/authoritative-server.md#host-a-defined-game) |
| Try a move without changing the live game | [Fork, save and resume](examples/custom-game.md#continue-a-match) |
| Compare strategies | [Simulate one match](examples/custom-game.md#simulate-a-match) or [a seeded batch](examples/custom-game.md#simulate-a-batch) |
| Investigate a failed run | [Rerun one case](testing-games.md#reproduce-an-interrupted-simulation) or [step through a record](concepts/deterministic-replay.md#step-through-a-record) |

For signatures, return values and imports, see the [Game API](api/game-api.md),
[1.0 contracts](api/contracts.md) and [package paths](api/index.md#package-imports). Updating an existing
project? Start with the [migration guide](api/migration.md).

## Three ways to play

| Player | Start here |
| --- | --- |
| **Human** | From a checkout, run `npm run blackjack`, `npm run cuttle` or `npm run poker` in a terminal, or try the [browser examples](examples/index.md). |
| **LLM** | Start the [Model Context Protocol server](ai/mcp.md) and ask your MCP client to play Blackjack or Cuttle with its tools. |
| **RL policy** | Use a [Gym- or PettingZoo-style environment](ai/rl-environments.md) with numeric observations, legal-action masks, and rewards. Run in TypeScript or connect [from Python](ai/python-bridge.md) to a supported game. |

## Advanced: state, sync & multiplayer

By default a match lives in an [Automerge document](concepts/crdt-state.md)
managed by the Engine. It supports [saves](persistence/index.md),
[branches](concepts/forkable-worlds.md) and [relay-assisted sync](networking/peer-sync.md).
Simulations and training can run the same rules [in memory](api/game-api.md#choose-a-backend)
without a document. A peer with the full document can inspect hidden hands
and recorded decisions. For private games, keep the match on an
[authoritative server](networking/authoritative-server.md) and send each
player only their own view. The [advanced Engine API](api/engine-api.md)
gives direct access to the document, replicated containers and registry actions.
