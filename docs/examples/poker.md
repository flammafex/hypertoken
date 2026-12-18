# Poker

Play heads-up Texas Hold’em against a bot in the terminal or browser.
`examples/poker/PokerGame.ts` defines one hand with `defineGame()`. The two
interfaces, simulated players and training environments all use its betting
rules and private seat views.

```bash
npm run poker

# Heads Up: serve just the built web folder
node examples/poker/web/build.js
python3 -m http.server 8080 -d examples/poker/web
```

Open `http://localhost:8080/?seed=59` and check or call through the river
against Sal with the default stakes. Both players make the same pair of
fives. The history shows the split pot and the button moves on the next deal.

## Follow a short all-in call

Save `play-poker.ts` at the root of a [checkout](../quick-start.md#set-up-a-checkout)
and run `npx tsx play-poker.ts`. In a [separate ESM project](../quick-start.md#install-in-a-separate-project),
copy `examples/poker/PokerGame.ts` and `examples/poker/HandEvaluator.ts`
to the same relative paths and [compile the example](custom-game.md#run-the-typescript-examples).

```ts
// play-poker.ts
import { nextPokerHand, poker } from "./examples/poker/PokerGame.js";

async function play() {
  const hand = await poker.create(
    { playerNames: ["Ada", "Bo"], stacks: [190, 40] },
    { seed: 0, record: true },
  );
  try {
    const bo = hand.forPlayer("Bo");
    await hand.play("Bo", { type: "call" });
    await hand.play("Ada", { type: "allIn" });
    const facing = bo.observe();
    console.log(facing.legalMoves.map(move => move.type).join(", "));
    if (facing.view.opponentHoleCards !== null) throw new Error("Early reveal");
    const call = await bo.play({ type: "allIn" });
    if (call.status !== "accepted") throw new Error(call.status);

    const replay = await poker.replay(hand.exportRecord());
    try {
      const { payouts, refunds } = replay.observe("Bo").view;
      const next = nextPokerHand(replay.state);
      console.log(`Next stacks: ${next.stacks?.join(", ")}`);
      return `${payouts.Bo} awarded to Bo, ${refunds.Ada} returned to Ada.`;
    } finally {
      await replay.close();
    }
  } finally {
    await hand.close();
  }
}

export const outcome = await play();
console.log(outcome);
```

Bo has 38 chips left and faces a bet of 188. The only legal moves are
`fold, allIn`. Calling all-in runs out the board. Both players contribute
40, so Bo wins 80 and Ada gets the unmatched 150 back. `payouts` excludes
`refunds`; the net gain is the award minus `player.committed`.
After a split pot, `view.winners` lists both recipients and `view.payouts`
shows the shares. `hand.status().winners` is empty, so a simulation counts
one draw.

## Play another hand

Use `poker.create(nextPokerHand(hand.state), { seed })` **after settlement**.
The next hand carries the stacks and stakes, increments `handNumber` and
rotates the button. An empty stack rebuys for `startingChips`, so stop at a
bust to play an elimination match. Close each hand when finished.

The host owns `hand.state`, the seed and the [record](../concepts/deterministic-replay.md).
Setup shuffles all 52 cards, then keeps only the cards the hand can use.
After the deal `state.deck` holds the unrevealed board cards, next card last.
Give a player only `hand.forPlayer(name)`. Its `view.opponentHoleCards` is
`null` until a contested showdown, even when somebody folds on the river.
`createHumanAdapter` and `createMcpAdapter` turn that session's legal moves
into numbered choices. For [simulation](custom-game.md#simulate-a-match),
use `createPokerBot("tight" | "balanced" | "loose")` from `PokerBot.ts`
for each seat. The bot returns an index in the current legal menu.

## Train a policy

`pokerRL(options)` from `PokerAEC.ts` supplies the encoding, action IDs,
rewards and infos to `createRLAdapter`. Match `extendedActions` to the table.
Bind with `{ fromStart: true }` when creating a hand to collect a result
decided by the blinds. A seat joining after settlement earns zero.
Unlike menu indices, policy IDs have fixed meanings:

| Layout | 0, 1, 2 | Raise slots, in order | All-in |
| --- | --- | --- | --- |
| Basic | Fold, check, call | 3–4: ½ pot, pot | 5 |
| Extended | Fold, check, call | 3–8: ⅓, ½, ⅔, 1, 1½, 2 pots | 9 |

`pokerActionMask(observation)` marks legal slots. `pokerActionOptions(view)`
reports chips added, including the call. A typed half-pot raise is
`{ type: "raise", payload: { potFraction: [1, 2] } }`.

`PokerAEC` uses [SessionAEC](../ai/rl-environments.md#host-a-defined-game).
Each `reset(seed)` starts a fresh hand. The seed selects the seat order and
independently starts the shuffle. Base rewards are net chips, including blinds.
A short blind can settle the hand during reset: `env.agents` is already empty
and `env.last(name)` returns that seat's result. Await `env.close()` after use.

```bash
npm run bridge -- --env poker --rich --extended --shaped
npx tsx examples/poker/train-example.ts
```

The [Python bridge](../ai/python-bridge.md) flags select 73 rich features
instead of 20 basic values, ten policy slots instead of six, and optional
reward shaping. Shaping compares consecutive views of the same seat. Read
each step to include intermediate signals. The final `info.shapedReward`
breaks down the final step; `last(name).reward` accumulates since the last
read. A hand settled during setup has no decision to shape.
