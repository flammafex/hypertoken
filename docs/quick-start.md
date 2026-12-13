# Quick Start

## Play a game

With Node.js 18 or newer and Git, clone the repository and deal a hand of Blackjack:

```bash
git clone https://git.carpocratian.org/sibyl/hypertoken.git
cd hypertoken
npm install
npm run build
npm run blackjack
```

Follow the terminal prompts to play. For other terminal examples, run these from the repository root:

```bash
npm run blackjack
npm run cuttle
npm run poker
```

For browser play, follow the [Blackjack](examples/blackjack.md) or [Cuttle](examples/cuttle.md) instructions.

## Let an LLM play

```bash
npm run --silent mcp
```

This is a stdio server, not an interactive game prompt. Have your MCP client launch it as described in the [MCP guide](ai/mcp.md), then ask the model to start a hand of Blackjack or a game of Cuttle.

## Run a training environment

For local Python training or evaluation, start the WebSocket bridge from the checkout:

```bash
npm run bridge -- --env hanabi --players 3
```

The [Python bridge guide](ai/python-bridge.md) shows how to connect to the default loopback address (`ws://127.0.0.1:9999`) and step through legal actions. If your policy runs in TypeScript, use an [environment directly](ai/rl-environments.md); there is no need to start the bridge.

## Build a game

1. Model the pieces with [tokens](concepts/tokens.md), the decks or piles with [stacks](concepts/stacks.md), and the board with [spaces](concepts/spaces.md).
2. Follow the [custom game recipe](examples/custom-game.md) to define setup, moves, and [rules](concepts/rules.md) with `defineGame()`. Create a match and submit decisions with `await match.play(player, move)`.
3. Define [player observations](examples/custom-game.md#player-observations). Give a human interface or AI adapter a [player session](examples/custom-game.md#player-sessions) with `match.forPlayer(player)` to read that seat's view and submit its moves.
4. Use [player adapters](examples/custom-game.md#player-adapters) to connect a labelled UI menu, an MCP client, or a policy with numeric inputs to the same match.

Run `npm run test:quick` for the core and engine checks, or `npm run test:unit` to include exporters. If you want to set up multiplayer, start with [deployment modes](architecture/deployment-modes.md) to choose between peer sync and an authoritative server.
