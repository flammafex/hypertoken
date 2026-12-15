# Liar’s Dice

Liar’s Dice is a reference game for [migrating to `defineGame()`](../api/migration.md#port-one-game-at-a-time).
The browser table, bots and training environment all use `liarsDice` from
`examples/liars-dice/LiarsDiceGame.ts`. A challenge is a useful test of a
hidden-information game: everyone learns the old roll, but each player sees
only their own new dice.

## Play in the browser

From a [checkout](../quick-start.md#set-up-a-checkout), run:

```bash
node examples/liars-dice/web/build.js
python3 -m http.server 8080 --bind 127.0.0.1 --directory examples/liars-dice/web
```

Open [the table](http://127.0.0.1:8080/?seed=24) to play first against
one to five opponents. Omit `?seed=24` for a fresh roll and a random seat.

A bid of **three fours** claims that at least three dice on the table are
fours or wild ones. Raise the quantity, raise the face at the same quantity,
or call **Liar!**. You can bid on faces 2–6. If the bid holds, the caller
loses a die. Otherwise the bidder loses one. The loser opens the next round
unless eliminated, in which case the next surviving player opens. The last
player with dice wins.

## Play one move, simulate the rest and verify the record

Save `play-dice.ts` at the checkout root and run `npx tsx play-dice.ts`.
To use a [separate ESM project](../quick-start.md#install-in-a-separate-project),
copy the four TypeScript files in `examples/liars-dice/` into the same
relative directory and [compile the program](custom-game.md#run-the-typescript-examples).
The game is application source; all its framework imports use public package paths.

```ts
// play-dice.ts
import { createHumanAdapter, simulateMatch } from "hypertoken-monorepo";
import { createLiarsDiceBot, liarsDice } from "./examples/liars-dice/index.js";

const match = await liarsDice.create(
  { numPlayers: 3, startingDice: 2 },
  { seed: 24, record: true },
);
try {
  const human = createHumanAdapter(match.forPlayer("player_0"));
  const menu = human.observe();
  console.log(menu.view.myDice.join(", "));
  const bid = await human.play(menu.menuId, 0); // one two
  if (bid.status !== "accepted") throw new Error(bid.status);

  const result = await simulateMatch(match, {
    agents: {
      player_0: createLiarsDiceBot("cautious"),
      player_1: createLiarsDiceBot("balanced"),
      player_2: createLiarsDiceBot("bold"),
    },
    agentSeed: 42,
    maxDecisions: 200,
  });
  if (result.status !== "finished") throw new Error(result.status);

  const record = match.exportRecord();
  const replay = await liarsDice.replay(record);
  try {
    const status = replay.status();
    if (status.phase !== "finished") throw new Error("Incomplete replay");
    console.log(`${status.winners[0]} won in ${record.decisions.length} moves.`);
  } finally {
    await replay.close();
  }
} finally {
  await match.close();
}
```

The opening roll is `2, 6`. The bots make 15 more decisions, so the verified
result is `player_0 won in 16 moves.` The match seed controls the dice.
`agentSeed` controls separate per-seat streams for bot choices. [Replay](../concepts/deterministic-replay.md)
uses the accepted moves and checks the result at each step without calling the bots.

## What a seat can see

Pass `match.forPlayer("player_1")` to a player adapter. Keep the match, seed,
snapshots and records on the host. `session.observe()` gives the seat its
`view`, public `status` and ordered `legalMoves`. Only the active seat has
choices. The menu comes from the view, so opponents' dice cannot affect it.

For example, start the three-seat match above and bid one two, then one
three. If `player_2` calls `liar`, `lastReveal.diceByPlayer` shows
`[[2,6],[2,1],[4,1]]`. Both wild ones count. The caller loses a die and
opens round two. `player_0` sees `[2,3]` under their own cup and counts
of two and one for the other seats. The reveal includes the lost die and
stays visible until the next challenge. A final challenge ends play without
rerolling.

| Consumer | How it uses a seat |
| --- | --- |
| Browser | `createHumanAdapter(session)` supplies the bid picker. Submit a choice with its original `menuId` and index. |
| LLM | `createMcpAdapter(session)` provides `game_observe` and `game_play` to your tool router. To connect a client, [serve that seat](../ai/mcp.md#serve-a-player-session) from your host. |
| Bot | `createLiarsDiceBot(style)` chooses an index in `legalMoves` from its own observation and random stream. |
| RL policy | `createRLAdapter(session, liarsDiceRL(options))` gives a fixed-size numeric frame. Pass the same player and dice counts used at setup. |

## Train over the bridge

```bash
npm run bridge -- --env liars-dice --players 3 --dice 5
```

`LiarsDiceAEC` uses [SessionAEC](../ai/rl-environments.md#host-a-defined-game)
to host one match per episode and bind an RL adapter to each seat.
Use it in [TypeScript](../ai/rl-environments.md) or through the
[Python bridge](../ai/python-bridge.md).

- **Action IDs** stay fixed as bids disappear. `0` challenges; a bid maps to
  `1 + (quantity - 1) * 5 + (face - 2)`. The opening human menu index `0`
  above is RL action `1`. Always apply the current mask.
- **Features** are the seat's own dice (six slots per die), dice counts
  (self first), bid quantity and face, last bidder, actor flag, total dice
  and round. With three players and five dice this gives 45 features and
  76 action slots.
- **Rewards** are zero during play, then `+1` for the winner and `-1`
  for every other seat. A seat that loses its last die waits with an empty
  mask until the episode ends. All seats terminate together.
