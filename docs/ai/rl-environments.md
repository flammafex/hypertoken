# Reinforcement-learning environments

## Control one seat

Use `createRLAdapter(session, options)` from the package root to put a
policy in a [live match alongside other players](../examples/custom-game.md#player-adapters).
The host creates the match and assigns the seat. The policy reads
`const frame = adapter.observe()` and submits
`await adapter.play(frame.menuId, actionId)`. Read a new frame after the
move or when another seat acts.

- `encode(observation)` returns exactly `observationSize` finite numbers.
  The input is the seat's projected observation, including its legal moves.
- `actionMask` has `actionCount` booleans. By default, action IDs follow
  menu order. Supply `actionId(move, observation)` for a stable mapping to
  policy outputs. IDs must be distinct integers from `0` to `actionCount - 1`.
  A waiting seat has no valid actions and `terminated` is false.
- The frame is deeply read-only, including the numeric `observation` and
  `actionMask` arrays. It includes the `StepResult` fields. `terminated` means the game
  finished and `truncated` is false. `info` is `{}` unless you supply
  `info({ before, after })`, which must return a plain JSON object.
- `reward` is what the seat earned since its **previous frame**, or since
  the adapter was created. The adapter reads the seat's observation when you
  create it, then passes `reward({ before, after })` two of that seat's
  observations. A policy that only looks on its own turn still collects
  teammates' points scored in between. Rereading the same frame returns the
  same reward; add each new frame's reward once.
- A host that creates the match can pass `createRLAdapter(session, options, { fromStart: true })`.
  The first frame then has no `before` and covers setup, too, for example a
  poker hand settled while posting the blinds. Both callbacks receive the
  same frozen `RLTransition`. Handle a missing `before` in both.
- The default, `terminalReward` from `/rl`, gives `+1` to a winner, `-1` to a
  loser and `0` for a draw, in the first frame after the game ends.
  Otherwise it is `0`. Call it from your own `reward` to add the result to
  intermediate signals.

```ts
import { terminalReward, type RLTransition } from "hypertoken-monorepo/rl";

// Points scored by any seat since the previous frame, plus the final result.
function reward<Moves>(transition: RLTransition<{ score: number }, Moves>): number {
  const { before, after } = transition;
  return after.view.score - (before?.view.score ?? 0) + terminalReward(transition);
}
```

Use synchronous, side-effect-free callbacks. To start a new episode,
create a new match and bind a new adapter to its player session.

## Environment interfaces

Import the environment classes and their types from `hypertoken-monorepo/rl`:

| Interface | How play advances |
|---|---|
| `GymEnvironment` | One policy takes one action; `step()` returns observation, reward, and done flags. |
| `SessionGym` | A Gym host for a `defineGame()` match with one decision maker. |
| `AECEnvironment` | Agents take turns. `agentSelection()` identifies the actor and `observe(agent)` returns that seat's numeric features. |
| `SessionAEC` | An AEC host for a `defineGame()` match with one RL adapter per seat. |
| `ParallelEnvironment` | One action dictionary advances a simultaneous round; `step()` returns maps keyed by agent. |
| `SessionParallel` | A parallel host for a `defineGame()` match in which every seat commits once per round. |

| Environment | Interface | Episode |
|---|---|---|
| [Blackjack](../examples/blackjack.md#train-one-policy) (`BlackjackAEC`) | AEC | 7 features and 5 actions. Each seat receives its bankroll change at settlement. |
| [Blackjack](../examples/blackjack.md#train-one-policy) (`BlackjackEnv`) | Gym | 19 features and 6 actions including surrender. Step rewards track wallet changes. |
| [Cuttle](../examples/cuttle.md#bots-and-training) (`CuttleAEC`) | AEC | Classic two-player game, 380 features and 500 slots. Shaping compares progress toward each goal; terminal rewards use the result. |
| [Hanabi](../examples/hanabi.md) (`HanabiAEC`) | AEC | Cooperative hints; every seat receives each score change, 171–274 features. |
| [Coup](../examples/coup.md) (`CoupAEC`) | AEC | First eligible responder, private exchanges, 120 features and 40 fixed action slots. |
| [Liar's Dice](../examples/liars-dice.md) (`LiarsDiceAEC`) | AEC | Escalating bids about hidden dice; last player with dice wins. |
| [Poker](../examples/poker.md#train-a-policy) (`PokerAEC`) | AEC | One fresh heads-up hand; 20 or 73 features, 6 or 10 action slots, net chip reward with optional shaping. |
| [Prisoner's Dilemma](../examples/prisoners-dilemma.md#train-both-seats) (`PrisonersDilemmaParallel`) | Parallel | Five features, two choices, and a payoff for each completed round. |

Call `await env.reset(seed)` before play. For a controlled run, keep policy randomness separate from game randomness and record the environment configuration, reset seed, and sequence of actions. For a turn-based policy, inspect `actionMask(agent)` on every turn; Cuttle's target action IDs, for example, depend on the current legal choices. AEC `last()` consumes only that agent's accrued reward, and `last(agent)` allows terminal reads after `agents` becomes empty.

Await each `reset()` and `step()` before starting the next operation.
Use `await env.close()` when finished so the environment can release its match.

## Train in memory

The eight training environments above default to **`"memory"`**. Each
`reset()` starts a fresh episode without building a game document. To run
the same training loop with a document, pass `backend: "document"` to the
constructor, for example `new PokerAEC({ backend: "document" })`. With the
same seed and actions, both backends give the policy the same features,
legal slots and rewards. The choice applies to every reset.

`VectorizedPoker` accepts the same option. For `SelfPlayManager`, set
`envConfig.backend`. The [Python bridge](python-bridge.md) uses the AEC
default unless you pass `--backend document` when starting the server.

`game.create()` and `simulateBatch()` default to **`"document"`**. In a
custom `SessionAEC`, `SessionGym` or `SessionParallel`, your `createMatch`
factory chooses the backend. To train in memory, use
`createMatch: seed => game.create(options, { seed, backend: "memory" })`.
Use the [document backend](../api/game-api.md#choose-a-backend) for games
with `install(engine)`. A `createRLAdapter` bound to an existing player
session uses that match's backend.

## Host one policy

Extend `SessionGym<View, Moves>` from `hypertoken-monorepo/rl` when one
seat makes every decision. Automatic play, such as drawing for the dealer,
belongs in the game. Pass a `SessionGymOptions` object with `player`,
`policy`, `createMatch`, and optional `seed` and `invalidReward` to
`super()`. Implement `render()` using `this.current()` for that seat's
observation. `actionSpace` and `observationSpace` are available before reset.

- `await env.reset(seed)` releases the previous episode, creates a match
  and returns the initial features. The binding uses `fromStart`. Use
  `await env.resetResult(seed)` **instead** to receive the whole initial
  `StepResult`, including any setup reward and termination.
- `getActionMask()` returns a copy. `await env.step(slot)` submits one
  legal policy slot. A masked or invalid slot leaves the decision in place
  and returns `invalidReward` (default `0`) with `info.invalidAction` and
  `info.actionAttempted`. A step after termination pays zero.
- Each playing position must name this seat as the only active player
  and offer a choice. A different actor or empty decision ends the
  episode with an error. Use `await env.close()` in a `finally` block.

See [Blackjack](../examples/blackjack.md#train-one-policy) for an executable
loop with a six-slot policy.

## Host a defined game

Extend `SessionAEC<View, Moves>` when a fixed roster of players uses the
same encoding and action space. See `CoupAEC.ts`, `HanabiAEC.ts`,
`LiarsDiceAEC.ts`, `PokerAEC.ts`, `BlackjackAEC.ts` and `CuttleAEC.ts`
under `examples/` in the checkout.

- Pass `players`, `policy`, `createMatch` and an optional default `seed`
  to `super()`. `policy` is the same `RLPlayerOptions` used for a single
  seat. The bridge can read the roster and spaces before the first reset.
  The default `observationSpace()` reports bounds of 0 and 1. Override it
  if your features use different bounds.
- `await env.reset(seed)` closes the previous match, calls `createMatch(seed)`
  and binds a new session per player. The host passes the low 32 bits of an
  integer seed to the factory. Without a seed the game chooses one. Bindings
  use `fromStart`. If setup ends the match, `agents` is empty immediately:
  call `last(name)` for each seat's reward and info without a step.
- Like simulation, `agentSelection()` follows the first seat with a legal
  choice in `match.status().activePlayers`, even with `privateTurns`.
  Only this seat has a nonempty mask, even if several players could
  [answer a claim](../examples/coup.md#response-windows) in the live match.
- If nobody can act in a playing position, the host reports a stalled episode.
  A stall or a failed transition (including encoding, reward or info) closes
  the match and clears the episode results. Start again with `reset()`.
  Accepted moves stay committed. An overlapping operation rejects as busy.
- Implement `render()`. Rewards and infos come from `policy`, so a single
  seat and the full episode report the same values.
- Without `policy.reward`, the host adds each seat's result once at the
  end. If you supply `policy.reward` or `policy.info`, the host reads every
  seat after **each** accepted step, including seats that are waiting.
  Calling `infos()` between steps doesn't change the next transition.
  In `HanabiAEC` a successful play gives
  every player `+1`; in `CoupAEC` a seat that loses its last card while
  play continues gets `-0.5`. A private move that leaves a waiting seat's
  frame unchanged never pays its previous reward again. All seats end together.
- When setup leaves the game in play, the opening frames establish a
  baseline. Rewards start at zero and `infos()` and `last(agent).info`
  stay empty until the first step.
- `observe()` and `actionMask()` return copies. Each seat's frame is read
  at most once per position. Only `step()` advances the match.

## Host simultaneous rounds

Extend `SessionParallel<View, Moves>` from `hypertoken-monorepo/rl` for
games where **every** player acts once per round. Pass `players`, `policy`,
`createMatch` and an optional `seed` as for `SessionAEC`. Implement
`render()` using `this.current(agent)` to read that seat's last published
observation. The environment owns the match for the episode.

1. `await env.reset(seed)` returns the opening observations by player.
   At every live round boundary the full roster must be active and each
   seat must have at least one legal move. Read `env.actionMask(agent)`
   and select one policy slot per player.
2. `await env.step({ Ada: 1, Bo: 0 })` checks the exact roster and resolves
   all slots against the starting menus before submitting anything. A
   missing, extra, masked or non-integer action rejects the step. Correct
   the map and retry the same round.
3. The host submits those commands through the bound sessions in `players`
   order, irrespective of dictionary order. The definition must **seal**
   the choices and keep the other seats' commands legal until the last
   submission. Each decision is committed separately and can be replayed.
   If a definition rejects a captured command mid-round, the host closes
   the episode. Start a new one with `reset()`.
4. Only after all decisions settle does the host publish `observations`,
   `rewards`, `infos`, `terminations` and `truncations`. The same
   `RLPlayerOptions` used by a single seat run once per seat per boundary.
   `before` and `after` span a whole round. The final result includes all
   players, with no legal actions left. `env.agents` is then empty.

See [Prisoner’s Dilemma](../examples/prisoners-dilemma.md#train-both-seats)
for a complete episode. Use `SessionAEC` instead when a response from one
player can cancel another player's opportunity to act, as in Coup.

## Run an episode

The example environments live in the checkout. After `npm run build`, run
this example from the repository root:

```typescript
import { mulberry32 } from "hypertoken-monorepo/engine";
import { HanabiAEC } from "./dist/examples/hanabi/HanabiAEC.js";

const env = new HanabiAEC({ numPlayers: 3 });
const rng = mulberry32(123);
try {
  await env.reset(42);
  for (const agent of env.agentIteration()) {
    const legal = env.actionMask(agent).flatMap((valid, i) => valid ? [i] : []);
    await env.step(legal[Math.floor(rng() * legal.length)]);
  }
  console.log(env.infos());
} finally {
  await env.close();
}
```

To drive the AEC games from Python, see [Python bridge](python-bridge.md). To play with a trained model in TypeScript, see [ONNX policy export](onnx-export.md). The environments and interfaces run without an ONNX runtime unless model inference is requested.
