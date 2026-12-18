# Quick Start

Use one file to play a turn, let a bot finish the game, and verify both
decisions. You'll need Node.js 18 or newer. If you already have the current
package installed, skip to [Build a game](#build-a-game).

## Set up a checkout

```bash
git clone https://git.carpocratian.org/sibyl/hypertoken.git
cd hypertoken
npm install
npm run build
```

You can now use `import ... from "hypertoken-monorepo"` in files at the
repository root. Rebuild after changing the library source.

### Install in a separate project

To use this checkout's API outside the repository, pack it into a new sibling
directory. Run these commands from the checkout:

```bash
mkdir ../my-game
npm pack --pack-destination ../my-game
cd ../my-game
npm init -y
npm pkg set type=module
npm install ./hypertoken-monorepo-*.tgz
```

Use this directory for the game files below. For a browser app, see
[Run the quick start in a browser](browser/index.md#run-the-quick-start-in-a-browser).

## Build a game

Ada and Bo take turns removing one or two stones. Whoever takes the last
stone wins. Save this as `first-game.mjs`:

```js
// first-game.mjs
import { defineGame, createHumanAdapter, simulateMatch } from "hypertoken-monorepo";

const game = defineGame({
  id: "last-stone",
  setup: () => ({ left: 3, next: "Ada" }),
  moves: {
    take: {
      apply: ({ state, player }, count) => ({
        left: state.left - count,
        next: player === "Ada" ? "Bo" : "Ada",
      }),
    },
  },
  observations: {
    players: () => ["Ada", "Bo"],
    status: ({ left, next }) => left > 0
      ? { phase: "playing", activePlayers: [next] }
      : { phase: "finished", winners: [next === "Ada" ? "Bo" : "Ada"] },
    view: ({ state }) => ({ left: state.left }),
    legalMoves: ({ view }) => [1, 2].filter(n => n <= view.left)
      .map(n => ({ type: "take", payload: n })),
  },
});

const match = await game.create(undefined, { seed: 42, record: true });
const ui = createHumanAdapter(match.forPlayer("Ada"), move => `Take ${move.payload}`);
const menu = ui.observe();
console.log(menu.choices.map(choice => choice.label).join(" or "));
const choice = await ui.play(menu.menuId, 1); // Ada chooses the second button.
if (choice.status !== "accepted") throw new Error("Read a fresh menu");

const result = await simulateMatch(match, {
  agents: { Bo: () => 0 }, // Choose the first legal move.
  maxDecisions: 1,
});
const record = match.exportRecord();
await match.close();
const replayed = await game.replay(JSON.parse(JSON.stringify(record)));
const status = replayed.status();
export const outcome = status.phase === "finished"
  ? `${status.winners[0]} won in ${record.decisions.length} moves.`
  : `${result.status}: ${status.activePlayers.join(", ")} to play.`;
console.log(outcome);
await replayed.close();
```

Run `node first-game.mjs`. Expect:

```text
Take 1 or Take 2
Bo won in 2 moves.
```

The host owns `match`. Ada's adapter sees only her session. The game
checks each submission against the current menu, so Bo can take only the one
remaining stone. The bot returns a **menu index**, not the number of stones.
Replay runs the recorded moves through the rules without calling either player.
The [browser example](browser/index.md#run-the-quick-start-in-a-browser)
imports `outcome` to show the result on the page.

Try changing Ada's choice to index `0`. Two stones remain, Bo takes one, and
the script prints `limit: Ada to play.` To let Ada finish, add `Ada: () => 0`
to `agents` and raise `maxDecisions` to `2`. Ada now wins in three moves.

## Next steps

- [Write a TypeScript game](examples/custom-game.md) with validation, automatic
  rules and private hands. Then [test and debug it](testing-games.md).
- [Look up a method](api/game-api.md) or [migrate an existing game](api/migration.md).
- For direct Engine operations on [tokens](concepts/tokens.md), [stacks](concepts/stacks.md)
  and [spaces](concepts/spaces.md), use the [advanced imports](api/index.md#package-imports).

## Play a game

Run these commands from the **repository root** to try the bundled examples:

```bash
npm run blackjack
npm run cuttle
npm run poker
```

For browser play, follow the [Blackjack](examples/blackjack.md#run-it), [Cuttle](examples/cuttle.md) or [Poker](examples/poker.md) instructions.
The Blackjack guide also shows how to [replay a round and carry its bankroll](examples/blackjack.md#carry-a-bankroll-across-rounds).
For multiplayer, [host a Cuttle room](examples/cuttle.md#authoritative-rooms)
and see why two decisions in the same turn need different menus.

To compare strategies in [Prisoner’s Dilemma](examples/prisoners-dilemma.md),
run `npm run prisoners-dilemma` for the demo or
`npm run pd:tournament -- --seed=42 --rounds=50` for all 91 pairings.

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

For multiplayer, see [deployment modes](architecture/deployment-modes.md).
