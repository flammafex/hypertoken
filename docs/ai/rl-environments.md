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
  finished; `truncated` is false and `info` is empty. The default reward is
  `+1` for a winner, `-1` for a loser, and `0` for a draw or ongoing game.
  Override it with `reward(observation)`. This is a signal for the current
  position: reading twice returns the same reward. Count it once.

Use synchronous, side-effect-free callbacks. To start a new episode,
create a new match and bind a new adapter to its player session.

## Environment interfaces

Import the environment classes and their types from `hypertoken-monorepo/rl`:

| Interface | How play advances |
|---|---|
| `GymEnvironment` | One policy takes one action; `step()` returns observation, reward, and done flags. |
| `AECEnvironment` | Agents take turns. `agentSelection()` identifies the actor and `observe(agent)` returns that seat's numeric features. |
| `SessionAEC` | An AEC host for a `defineGame()` match with one RL adapter per seat. |
| `ParallelEnvironment` | One action dictionary advances a simultaneous round; `step()` returns maps keyed by agent. |

| Environment | Interface | Episode |
|---|---|---|
| Blackjack (`BlackjackAEC`) | AEC | One round against the dealer, bankroll-delta reward. |
| Blackjack (`BlackjackEnv`) | Gym | One round with surrender and additional hand features. |
| [Cuttle](../examples/cuttle.md) (`CuttleAEC`) | AEC | Two-player card combat; per-state shaping and win/loss rewards. |
| [Hanabi](../examples/hanabi.md) (`HanabiAEC`) | AEC | Cooperative hints; every seat receives each score change, 171–274 features. |
| [Coup](../examples/coup.md) (`CoupAEC`) | AEC | First eligible responder, private exchanges, 120 features and 40 fixed action slots. |
| [Liar's Dice](../examples/liars-dice.md) (`LiarsDiceAEC`) | AEC | Escalating bids about hidden dice; last player with dice wins. |
| [Poker](../examples/poker.md) (`PokerAEC`) | AEC | One fresh heads-up Hold'em hand; net chip reward by default, optional shaping. |
| [Prisoner's Dilemma](../examples/prisoners-dilemma.md) (`PrisonersDilemmaParallel`) | Parallel | A fixed number of simultaneous cooperate/defect rounds in TypeScript. |

Call `await env.reset(seed)` before play. For a controlled run, keep policy randomness separate from game randomness and record the environment configuration, reset seed, and sequence of actions. For a turn-based policy, inspect `actionMask(agent)` on every turn; Cuttle's target action IDs, for example, depend on the current legal choices. AEC `last()` consumes only that agent's accrued reward, and `last(agent)` allows terminal reads after `agents` becomes empty.

Await each `reset()` and `step()` before starting the next operation.
Use `await env.close()` when finished so the environment can release its match.

## Host a defined game

Extend `SessionAEC<View, Moves>` when a fixed roster of players uses the
same encoding and action space. See `CoupAEC.ts`, `HanabiAEC.ts` and
`LiarsDiceAEC.ts` under `examples/` in the checkout.

- Pass `players`, `policy`, `createMatch` and an optional default `seed`
  to `super()`. `policy` is the same `RLPlayerOptions` used for a single
  seat. The bridge can read the roster and spaces before the first reset.
  The default `observationSpace()` reports bounds of 0 and 1. Override it
  if your features use different bounds.
- `await env.reset(seed)` closes the previous match, calls `createMatch(seed)`
  and binds a new session per player. The host passes the low 32 bits of an
  integer seed to the factory. Without a seed the game chooses one.
- `agentSelection()` follows the first ID in `status.activePlayers`.
  Only this seat has a nonempty mask, even if several players could
  [answer a claim](../examples/coup.md#response-windows) in the live match.
- Implement `onStep(after)` and `render()`. After a successful step, `after`
  is the **acting seat's** observation of the resulting position. Use public
  fields for shared infos. For example, `CoupAEC` uses `addReward()` to
  give `-0.5` to a seat eliminated while play continues. The host ends all
  seats together.
- Without `policy.reward`, the host adds each seat's win, loss or draw signal
  once at the end. With it, every seat's reward is added once after **each**
  accepted step, including seats that are waiting. `HanabiAEC` returns the
  public score change, so a successful play gives every player `+1`.
- `observe()` and `actionMask()` return copies. Each seat's frame is read
  at most once per position. Only `step()` advances the match.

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
