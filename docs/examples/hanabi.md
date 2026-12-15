# Hanabi

In Hanabi you see your teammates' cards, but you hold your own cards facing
away. The team builds five fireworks, one per color, from 1 to 5. A hint
about a number or color identifies **every** matching card in a teammate's
hand. It also rules that value out for every other card they currently hold.

`examples/hanabi/HanabiGame.ts` is a [reference definition](../api/migration.md#port-one-game-at-a-time)
for cooperative play. Player sessions, simulations and the training
environment all use `hanabi`.

## Follow a hint through a draw

Save `play-hanabi.ts` at the root of a [checkout](../quick-start.md#set-up-a-checkout)
and run `npx tsx play-hanabi.ts`. In a [separate ESM project](../quick-start.md#install-in-a-separate-project),
copy `examples/hanabi/HanabiGame.ts` to the same relative path and
[compile the example](custom-game.md#run-the-typescript-examples).

```ts
// play-hanabi.ts
import { simulateMatch, type SimulationAgent } from "hypertoken-monorepo";
import {
  hanabi, type HanabiMoves, type HanabiPlayerView,
} from "./examples/hanabi/HanabiGame.js";

// Play a fully identified card when safe. Otherwise sample a legal choice.
const choose: SimulationAgent<HanabiPlayerView, HanabiMoves> = ({ view, legalMoves }, random) => {
  const safe = legalMoves.findIndex(move => {
    if (move.type !== "play") return false;
    const k = view.myKnowledge[move.payload.cardIndex];
    return k.color !== null && k.number === view.fireworks[k.color] + 1;
  });
  return safe < 0 ? random.int(legalMoves.length) : safe;
};

async function play() {
  const match = await hanabi.create({ numPlayers: 3 }, { seed: 7, record: true });
  try {
    const second = match.forPlayer("player_1");
    await match.play("player_0", {
      type: "hint", payload: { targetPlayer: 1, hintType: "number", value: 1 },
    });
    const hand = second.observe().view.myKnowledge;
    console.log(hand.map(k => k.number ?? "?").join(" "));
    await match.play("player_1", { type: "play", payload: { cardIndex: 1 } });
    console.log(second.observe().view.lastActionResult);

    const result = await simulateMatch(match, {
      agents: { player_0: choose, player_1: choose, player_2: choose },
      agentSeed: 42, maxDecisions: 100,
    });
    if (result.status !== "finished") throw new Error(result.status);
    const record = match.exportRecord();
    const replay = await hanabi.replay(record);
    try {
      return `${replay.state.score} points in ${record.decisions.length} moves.`;
    } finally {
      await replay.close();
    }
  } finally {
    await match.close();
  }
}

export const outcome = await play();
console.log(outcome);
```

The second seat sees `? 1 1 ? ?`. Playing slot `1` reveals `Played green 1`
and earns a point for **every** player. The other known 1 slides left with
its hints. The replacement card starts with no hints, even though the other
players see it immediately. The verified replay prints `5 points in 26 moves.`

## What a seat can see

Give each participant a single `match.forPlayer(id)` session. Bind it to
`createHumanAdapter`, `createMcpAdapter` or `createRLAdapter` for the
[corresponding interface](../api/game-api.md#players-and-adapters).

- `myKnowledge` has one entry per held card. `color` and `number` start as
  `null`. `notColors` and `notNumbers` list excluded values in hint order.
- `otherHands` lists the other seats in table order, with their actual cards.
  The menu can offer a hint only for a value present in one of those hands.
- Fireworks, discards, token counts, deck size, score and the last action
  and result are public. The deck order, complete hands, seed,
  snapshots and [record](../concepts/deterministic-replay.md) belong to the host.
  The training bridge is also a host: a client can query multiple seats.

Hints spend one of eight information tokens. Discarding returns one and
is unavailable at eight. Completing a firework also returns one, up to
eight. A misplay costs one of three lives. Play ends on the third misplay,
at 25 points, or at the end of the final round. As in the original example,
the draw that empties the deck counts as the first turn of that round.
All seats win together at 25. Other finishes have an empty `winners` list;
use `view.score` to compare team performance.

## Train a cooperative policy

```bash
npm run bridge -- --env hanabi --players 3
```

Use `createRLAdapter(session, hanabiRL({ numPlayers }))` for one seat or
`HanabiAEC` for an episode in [TypeScript](../ai/rl-environments.md#host-a-defined-game)
or through the [Python bridge](../ai/python-bridge.md). Copy `HanabiAEC.ts`
and `index.ts` alongside the definition for the TypeScript training API.

| Players | Cards per hand | Features | Action slots |
| --- | --- | --- | --- |
| 2 | 5 | 171 | 20 |
| 3 | 5 | 222 | 30 |
| 4 | 4 | 233 | 38 |
| 5 | 4 | 274 | 48 |

The first ten features per own card encode five colors and five numbers:
`1` for a positive hint, `0` for an exclusion, `0.2` for an unmarked value.
Visible hands follow in seat order, then fireworks, information and life
tokens, deck fraction, current player and normalized discard counts. Empty
slots are zero-filled.

Policy IDs reserve one block each for playing and discarding by slot, then
all color hints, then all number hints. Hint targets skip the acting seat:
`Hint P0` means the first **other** hand. At three players, action `20` is
the first number hint to that hand. `hanabiActionId(move, observation)`
maps a legal move to its policy ID. A simulation agent instead returns an
index in `legalMoves`.

`hanabiRL()` rewards the change in the team score since the seat's
previous frame. Every successful play is worth `+1` to every player, and
a seat that only looks on its own turn still collects its teammates'
points. A complete episode adds up to the final score. `HanabiAEC` reads
every seat after each step, and `last(agent)` consumes only that seat's
accumulated points. Each seat's `info` reports the score, tokens and last
action and result.
