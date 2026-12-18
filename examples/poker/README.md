# Heads-up Texas Hold’em

Run these commands from the repository root. The default table starts with
100 chips per seat and blinds of 1 and 2.

```bash
npm run poker

# Heads Up in the browser
node examples/poker/web/build.js
python3 -m http.server 8080 -d examples/poker/web
```

Open [Heads Up](http://localhost:8080/?seed=59), choose Sal at the default
stakes, then press **C** to check or call through the river. The hand ends
in a split pot. Press **N** to deal again. The browser needs the built
`poker.bundle.min.js` and `automerge.wasm` alongside the static assets in
`web/`. Once cached, the game works offline.

## One match per hand

The [Poker guide](../../docs/examples/poker.md) plays and replays a short
all-in call. Both the terminal and browser use the same definition:

- `PokerGame.ts` exports `poker`. The host creates a hand with
  `await poker.create(options, { seed, record: true })`. Only the host
  gets the position, record and remaining board cards.
- `hand.forPlayer(name)` gives a seat its own cards, the public table and
  legal moves. The other hand stays hidden until a contested showdown,
  including when someone folds on the river.
- `PokerBot.ts` exports `createPokerBot(style)` for `tight`, `balanced`
  and `loose` play. It consumes a seat observation and a separate random
  stream and returns a legal-menu index for [simulation](../../docs/examples/custom-game.md#simulate-a-match).
- `nextPokerHand(hand.state)` produces the next setup options after
  settlement. It carries the stacks, advances the hand number and rotates
  the button. Stop at a bust to avoid a rebuy. Await `hand.close()` when
  finished with each hand.

## Train and evaluate

```bash
npx tsx examples/poker/train-example.ts
npm run bridge -- --env poker --rich --extended --shaped
```

`PokerAEC` hosts one fresh hand per `reset(seed)`. Use `pokerRL()` with
`createRLAdapter` for a single seat. The [Python bridge](../../docs/ai/python-bridge.md)
exposes the whole episode over WebSocket. Its Poker flags are independent:

| Flag | Default | With the flag |
| --- | --- | --- |
| `--rich` | 20 values | 73 features including draws, board texture and pot odds |
| `--extended` | 6 action slots | 10 slots with more raise sizes |
| `--shaped` | Net chips including blinds | Adds signals based on the seat's pre- and post-move views |

Select only actions allowed by `actionMask(agent)`. A policy slot is
fixed; the same move's index in a legal menu can change. `env.last(agent)`
reads and clears that seat's accrued reward. Read it even if the blinds
ended the hand at reset. `info.shapedReward` describes the final step
when shaping is enabled.

`SelfPlayManager` passes each policy its own seeded random function as the
fourth argument. `runMatch()` closes its environment. Callers of `runHand()`
own the returned environment. `VectorizedPoker.stepDual()` returns both
seats' rewards before any auto-reset and the next observations afterward.
Await `close()` on environments you own.

## Verify

```bash
node test/run-all.js --filter Poker
npm run test:rl
npm run test:rl:bridge
```

The [reference tests](../../docs/TESTING.md#reference-games) compare the
previous game's seeded deals, masks, betting decisions and chip results.
They also check privacy, replay, stack carryover and corrected reward shaping.
