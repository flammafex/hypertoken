# Blackjack

Blackjack uses one `defineGame()` match per round. The terminal, browser,
MCP tools, bots and training environments all play that definition.
The host chooses whether to carry the table into another round or reset
the shoe and bankroll for a new episode.

## Run it

From a checkout, run `npm install` and `npm run build`, then:

```bash
npm run blackjack -- --seed 0
node dist/examples/blackjack/agents/tournament.js 100 42
```

Enter a bet, or build one with `chip 5`, `chip 25`, `undo`, `clear` and
`deal`. Choose an action by name or menu number. `q` leaves the table.
Add `--european` for a dealer who draws the second card after the players.
The tournament gives each of four policies the same 100 opening shuffles.

For the browser, build the bundle and serve the resulting directory:

```bash
node examples/blackjack/web/build.js
python3 -m http.server 8080 --directory examples/blackjack/web
```

Open [localhost:8080](http://localhost:8080). Choose a solo game or up to
five computer opponents. Table rules control the limits, decks, soft 17,
surrender, re-splitting aces and four optional side bets. Practice tools
include automatic betting, counting and a fixed shuffle number. The browser
burns a card from each new shoe and the full table deals the dealer into
each pass, so match those options when reproducing a deal outside the UI.

## Carry a bankroll across rounds

Here the first round wins 10. Replay it, then use the verified result to
start round two with a bet of 25. The second round loses, leaving 985.
The example runs in Node and in the browser. Use the `examples/blackjack/`
source from the checkout alongside your program.

```ts
// play-blackjack.ts
import { createHumanAdapter } from "hypertoken-monorepo";
import { blackjack, nextBlackjackRound } from "./examples/blackjack/BlackjackGame.js";

const first = await blackjack.create({}, { seed: 0, record: true });
export let outcome: string;
try {
  const seat = createHumanAdapter(first.forPlayer("Player"));
  const menu = seat.observe();
  console.log(menu.choices.map(c => c.label).join(", "));
  const stand = menu.choices.find(c => c.move.type === "stand")!;
  const result = await seat.play(menu.menuId, stand.index);
  if (result.status !== "accepted") throw new Error("Stand failed");

  const verified = await blackjack.replay(first.exportRecord());
  try {
    console.log(`Round 1: ${verified.state.players[0].bankroll}`);
    const options = nextBlackjackRound(verified.state, [{ bet: 25 }]);
    const second = await blackjack.create(options, { seed: 1 });
    try {
      await second.play("Player", { type: "stand" });
      outcome = `Round ${second.state.round}: ${second.state.players[0].bankroll}`;
      console.log(outcome);
    } finally {
      await second.close();
    }
  } finally {
    await verified.close();
  }
} finally {
  await first.close();
}
```

`nextBlackjackRound` requires a finished position. It carries the rules,
players, wallets, remaining shoe and running count. At the cut card it
requests a fresh shuffle and resets the count. A new seed controls any
new shuffle; it does not reorder the remaining cards. Each record includes
its own starting position inputs, so replaying round two needs no prior log.

Supply one wager per seat in roster order. A zero bet sits out; at least
one player must bet. Without a wager list, players repeat the opening
stake, capped by available funds, or sit out below the minimum. Doubles,
extra hands, insurance and side bets do not roll over.

## What a seat can see

The host passes `match.forPlayer(name)` to a player adapter. Its `view`
contains public hands, wagers, the visible dealer cards and a count based
on exposed cards. `view.me` adds the seat's own wallet, insurance and
side-bet results. The American hole card, shoe order, other wallets,
continuation, seeds and records stay with the host during play.

- A standard American table checks a ten-valued up card before ordinary
  play. With an ace showing, each eligible player can buy insurance or
  decline before the peek. If enabled, early surrender comes before the
  check and late surrender is a first-hand choice during play.
- A natural pays 3:2 and needs no dealer draw beyond the comparison.
  Split hands settle separately. A split 21 pays 1:1. Split aces receive
  one card each, with a decision only if another split is available.
- `offeredSideBets` defaults to `[]`. Put stakes in each player's `sideBets`
  map. Perfect Pairs, 21+3, Royal Match and Super Sevens settle on the
  initial deal. Lucky Ladies and Buster Blackjack wait for dealer completion.
  Buster can require drawing even when the main hand busted. `returned`
  on a hand and `totalReturn` on a side bet include any returned stake.

For local network play, run these commands in three terminals:

```bash
npm run blackjack:server
npm run blackjack:client -- Alice
npm run blackjack:client -- Bob
```

The server owns the match. Each connection gets the text and available
actions for its chair. The host checks the round, menu ID and index against
that seat before applying a move. Alice and Bob select empty chairs by
name; the demo binds to loopback by default. Use `BLACKJACK_SEED` on the
host to reproduce the initial deal. For an LLM, see [Blackjack over MCP](../ai/mcp.md).

## Train one policy

`BlackjackEnv` extends [SessionGym](../ai/rl-environments.md#host-one-policy).
The following policy stands on every hand. The fixed seed makes this a
single losing round.

```ts
// train-blackjack.ts
import { Actions, BlackjackEnv } from "./examples/blackjack/BlackjackEnv.js";

const env = new BlackjackEnv({ numDecks: 1 });
try {
  let frame = await env.resetResult(0);
  console.log(`${frame.observation.length} features, ${env.getActionMask().length} slots`);
  let reward = frame.reward;
  while (!frame.terminated && !frame.truncated) {
    if (!env.getActionMask()[Actions.STAND]) throw new Error("Cannot stand");
    frame = await env.step(Actions.STAND);
    reward += frame.reward;
  }
  console.log(`Reward: ${reward}, bankroll: ${frame.info.bankroll}`);
} finally {
  await env.close();
}
```

Both training hosts start each reset with fresh funds and a shuffled shoe.
They use the definition's deferred peek, so the policy gets its historical
first decision even on a natural. Use the mask: the layouts differ.

| Host | Features | Slots in order | Reward |
| --- | --- | --- | --- |
| `BlackjackEnv` | 19 | hit, stand, double, split, surrender, insurance | First action includes the ante, then each wallet change. A masked action costs 0.1 without advancing. |
| `BlackjackAEC` | 7 | hit, stand, double, split, insurance | Each seat's closing balance minus its opening balance, paid at the end. |

The [Python bridge](../ai/python-bridge.md) uses the AEC layout even for
one seat. For an existing live session, `blackjackRL("gym")` and
`blackjackRL("aec")` supply the corresponding `createRLAdapter` policies.
Disable surrender for the five-slot layout. In an explicit insurance or
early-surrender window, the stand slot declines the offer.
Reading other players' turns before your first action costs nothing. If
your hand settles without a decision, the Gym policy reports the net
result at settlement. Bind with `{ fromStart: true }` to include a round
that settles during setup. A seat sitting out has no legal slots and earns zero.
