# Liar's Dice

One [`defineGame()` definition](LiarsDiceGame.ts) runs the browser table,
the bots, the training environment and verified replay. See the
[worked example](../../docs/examples/liars-dice.md) to play the first bid
and let the bots finish, or follow the
[migration steps](../../docs/api/migration.md#port-one-game-at-a-time) for your own game.

## Play

From the repository root after `npm install`:

```bash
node examples/liars-dice/web/build.js
python3 -m http.server 8080 --bind 127.0.0.1 --directory examples/liars-dice/web
```

Open <http://127.0.0.1:8080/> and choose one to five computer opponents.
Add `?seed=24` to open the bidding from seat zero with repeatable rolls.
For deployment, serve the built `web/` directory with `.wasm` files served
as `application/wasm`.

Bid how many dice on the table show a face from 2 to 6. Ones are wild.
Raise the quantity or, at the same quantity, the face. A challenge costs
the bidder one die if the claim is false, or the caller one if it's true.
The loser opens the next round unless eliminated. Last cup standing wins.

## Follow a challenge

In a TypeScript file next to `index.ts`:

```ts
import { liarsDice } from "./index.js";

const match = await liarsDice.create(
  { numPlayers: 3, startingDice: 2 },
  { seed: 24, record: true },
);
try {
  const seat = match.forPlayer("player_0");
  await match.play("player_0", { type: "bid", payload: { quantity: 1, face: 2 } });
  await match.play("player_1", { type: "bid", payload: { quantity: 1, face: 3 } });
  await match.play("player_2", { type: "liar" });
  const { view } = seat.observe();
  console.log(view.lastReveal?.diceByPlayer); // [[2, 6], [2, 1], [4, 1]]
  console.log(view.myDice);                   // [2, 3]
} finally {
  await match.close();
}
```

The host submits all three moves here. Give a player only their session or
an adapter bound to it. The caller loses a die because both wild ones count.
The reveal includes the lost die; the caller's new roll stays private.

## Consumers

- [`LiarsDiceGame.ts`](LiarsDiceGame.ts) owns setup, the legal menu, both
  moves, the seat projection and public status. Defaults: two players,
  five dice each. Pass the match seed separately from setup options.
- [`LiarsDiceBot.ts`](LiarsDiceBot.ts) exports `createLiarsDiceBot(style)`.
  `cautious`, `balanced` and `bold` use the seat observation and a separate
  random stream to choose a menu index. Use the same functions with
  `simulateMatch()` or `simulateBatch()`.
- [`web/liars-dice-entry.js`](web/liars-dice-entry.js) owns the local match.
  The renderer reads a human adapter. `createMcpAdapter(session)` offers the
  same choices to an [LLM tool router](../../docs/ai/mcp.md#serve-a-player-session).
- [`LiarsDiceAEC.ts`](LiarsDiceAEC.ts) exports `liarsDiceRL(options)` for a
  single policy and `LiarsDiceAEC` for a full episode. Call `await env.reset(seed)`
  before play and `await env.close()` when done. Action `0` challenges;
  bids use `1 + (quantity - 1) * 5 + (face - 2)`.

```bash
npm run bridge -- --env liars-dice --players 3 --dice 5
```

## Verify

```bash
node test/run-all.js --filter LiarsDice   # Historical traces, adapters, continuation and replay
npm run test:liars-dice                   # Privacy, challenge resolution and 420 seeded bot games
npm run test:rl:bridge                    # WebSocket episode lifecycle
npm run test:package                      # Compile and run against an isolated installation
```
