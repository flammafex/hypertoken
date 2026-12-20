# Coup

One [`defineGame()` definition](CoupGame.ts) drives the browser table,
human, MCP and RL seats, bots, simulations and verified replay.
The [worked example](../../docs/examples/coup.md) follows a private
exchange through to a verified win.

## Play the Coup browser app (Ouster)

From the repository root after `npm install`:

```bash
node examples/coup/web/build.js
python3 -m http.server 8080 --bind 127.0.0.1 --directory examples/coup/web
```

Open <http://127.0.0.1:8080/> and choose one to five computer opponents.
Add `?seed=7` to take the first turn with a repeatable deal. To deploy,
serve the built `web/` directory with `.wasm` served as `application/wasm`.

Each player starts with two hidden cards and two coins. A revealed card
loses its influence. Last player with influence wins. Take income (+1),
ask for foreign aid (+2) or pay 7 to oust a player’s card. At 10 or more
coins you must oust. You can also claim a role, honestly or as a bluff:

| Role | Action | Blocks |
| --- | --- | --- |
| Duke | Tax: take 3 | Foreign aid |
| Assassin | Pay 3 to make a target lose a card | — |
| Captain | Steal up to 2 | Steal |
| Ambassador | Draw 2, keep as many as you had | Steal |
| Contessa | — | Assassination |

Challenge a claim or a block. A player who proves the role shuffles it
back and draws a replacement. The challenger loses a card. A caught
bluffer loses a card instead. A disproven Assassin gets the 3 coins back.

## Run a challenge

In a TypeScript file next to `index.ts`:

```ts
import { coup } from "./index.js";

const game = await coup.create({ numPlayers: 3 }, { seed: 7, record: true });
try {
  const seat = game.forPlayer("player_0");
  await game.play("player_0", { type: "steal", payload: { target: 1 } });
  await game.play("player_2", { type: "challenge" });
  console.log(seat.observe().view.mustLoseInfluence); // 2
  await game.play("player_2", { type: "lose", payload: { index: 0 } });
  console.log(game.status()); // { phase: 'playing', activePlayers: ['player_1'] }
} finally {
  await game.close();
}
```

This script controls the host. Give each player only their session.
Player 0 proved Captain, so player 2 had to reveal a card. Player 1 can
now block or pass. `view.currentPlayer` is still 0.

## Connect a player

- [`web/coup-entry.js`](web/coup-entry.js) binds a human adapter and a
  session per bot. Ouster asks the human first, then bots clockwise. It
  commits one response per window. `createMcpAdapter(session)` exposes
  the same legal choices to an [LLM](../../docs/ai/mcp.md#serve-a-player-session).
- [`CoupBot.ts`](CoupBot.ts) exports `createCoupBot(style)` for `cautious`,
  `balanced` and `bold` agents. Each chooses a menu index from its frozen
  observation and independent random stream. Pass the functions directly
  to `simulateMatch()` or `simulateBatch()`.
- [`CoupAEC.ts`](CoupAEC.ts) exports `coupRL()` for one policy and
  `CoupAEC` for a whole episode. AEC and simulation use the first eligible
  responder. See [action slots and rewards](../../docs/examples/coup.md#train-over-the-bridge).
  Call `await env.reset(seed)` before playing and `await env.close()` when done.

```bash
npm run bridge -- --env coup --players 4
```

## Verify

```bash
node test/run-all.js --filter Coup     # Historical traces, privacy, continuation and replay
npm run test:coup                      # Resolution checks and 200 seeded bot games
npm run test:rl:bridge                 # WebSocket episodes
npm run test:package -- --node-only     # Local installed consumer and executable guide
```
