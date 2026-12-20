# Coup

Coup is a [reference game](../api/migration.md#port-one-game-at-a-time) for
decisions that several players can answer. Its browser, bots and training
environment all use `coup` from `examples/coup/CoupGame.ts`. The definition
decides who may act. The host decides whom to ask first.

## Play in the browser

From a [checkout](../quick-start.md#set-up-a-checkout), run:

```bash
node examples/coup/web/build.js
python3 -m http.server 8080 --bind 127.0.0.1 --directory examples/coup/web
```

Open [Ouster](http://127.0.0.1:8080/?seed=7), the Coup browser app, and
choose one to five opponents. `?seed=7` puts you in seat zero with an
Assassin and a Captain. Omit the seed for a fresh deal and a random seat.

Each player starts with two coins and two hidden cards. You can claim a
role even if you don't hold it. If someone challenges, either you prove
the claim and draw a replacement or your bluff fails. The loser reveals
one card. The last player with a hidden card wins.

## Follow a private exchange

Save `play-coup.ts` at the checkout root and run `npx tsx play-coup.ts`.
For a [separate ESM project](../quick-start.md#install-in-a-separate-project),
copy the four TypeScript files in `examples/coup/` into the same relative
directory and [compile the example](custom-game.md#run-the-typescript-examples).

```ts
// play-coup.ts
import { simulateMatch } from "hypertoken-monorepo";
import { coup, createCoupBot } from "./examples/coup/index.js";

const match = await coup.create({ numPlayers: 3 }, { seed: 7, record: true });
try {
  const first = match.forPlayer("player_0");
  await match.play("player_0", { type: "exchange" });
  const window = match.status();
  if (window.phase !== "playing") throw new Error("Expected a response");
  console.log(window.activePlayers.join(", "));

  // Both opponents decline. The host submits one pass for the window.
  await match.play("player_2", { type: "pass" });
  console.log(first.observe().view.exchangeOptions?.join(", "));
  await match.play("player_0", { type: "keep", payload: { indices: [0, 2] } });

  const result = await simulateMatch(match, {
    agents: {
      player_0: createCoupBot("cautious"),
      player_1: createCoupBot(),
      player_2: createCoupBot("bold"),
    },
    agentSeed: 42,
    maxDecisions: 200,
  });
  if (result.status !== "finished") throw new Error(result.status);
  const record = match.exportRecord();
  const replay = await coup.replay(record);
  try {
    const end = replay.status();
    if (end.phase !== "finished") throw new Error("Incomplete replay");
    console.log(`${end.winners[0]} won in ${record.decisions.length} moves.`);
  } finally {
    await replay.close();
  }
} finally {
  await match.close();
}
```

The first line is `player_1, player_2`. Only the exchanging seat sees
`assassin, captain, duke, captain`. The two held cards come first, followed
by two draws. Keeping indices `0` and `2` returns both Captains to the deck
and reshuffles it. The verified result is `player_0 won in 38 moves.`

The script runs as the host. Give a human, LLM or policy **one** session
through `createHumanAdapter`, `createMcpAdapter` or `createRLAdapter`.
The other seats have `exchangeOptions: null` and no keep menu. Everyone
sees coins, influence counts, revealed roles, pending claims and recent
public claims. Keep the seed, deck, snapshots and [record](../concepts/deterministic-replay.md)
on the host: the record includes private choices.

## Response windows

`view.currentPlayer` owns the turn. `status.activePlayers` lists the seats
that can decide **now**, in seat order. A claim can be challenged by any
other live player. Anyone else can block foreign aid, but only the target
can block a steal or assassination. A block opens a new challenge window.

One accepted response closes the window, including `pass`. The browser
asks the human first if eligible, then bots clockwise from the claimant.
It submits the first intervention or one pass after everyone declines.
The AEC environment and `simulateMatch` take the first eligible seat's
answer. A stale menu from another responder cannot reopen the window.

For example, a failed challenge against an Assassin costs the challenger
one card. If the target survives, they can still block. A disproven block
costs a card and lets the attack proceed once if the target is still alive.
The two losses are separate decisions. An Assassin caught bluffing gets
the three coins back; a successful block leaves them spent.

## Train over the bridge

```bash
npm run bridge -- --env coup --players 4
```

Use `createRLAdapter(session, coupRL())` for one policy or `CoupAEC` for
the full episode in [TypeScript](../ai/rl-environments.md) or via the
[Python bridge](../ai/python-bridge.md). Both use **120 features** and
**40 fixed action slots** for every table size. Only the selected AEC
agent has a nonempty mask. `getActionNames()` lists the slots.

| Slots | Meaning |
| --- | --- |
| 0–3 | Income, foreign aid, tax, exchange |
| 4–9, 10–15, 16–21 | Coup, assassinate, steal, each indexed by target seat |
| 22–23 | Challenge, pass |
| 24–27 | Block as Duke, Contessa, Captain, Ambassador |
| 28–29 | Reveal card 0 or 1 |
| 30–35 | Keep `0,1`, `0,2`, `0,3`, `1,2`, `1,3` or `2,3` |
| 36–39 | Keep one card by index; a one-card exchange offers three cards, so slot 39 (`keep:3`) is reserved |

Features encode your cards and coins, five padded opponent slots, phase,
turn owner, pending action and block, then four private exchange slots.
`coupRL()` gives `-0.5` to a seat that loses its last card before the final
move, and `+1` to the winner and `-1` to every other seat at the end. A
single seat receives the penalty in its next frame. In `CoupAEC` all seats
terminate together, and an eliminated player can still read the accumulated
reward with `last(agent)`. Each seat's `info` reports the phase, its coins,
whether it is still in and the last public action.
