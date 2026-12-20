# Roadmap

This page records intended direction, not a commitment or release schedule.
Items are provisional and may change as implementation and security review
clarify priorities.

## Framework stabilization

The goal for 1.0 is a stable path from a single definition to human play,
LLM tools, training, simulation and verified replay. The milestones describe
framework work; they are independent of the [versions inside saved data](api/migration.md#check-saved-data-and-records).

| Milestone | Focus |
| --- | --- |
| 0.7 | Deterministic continuation and [verified replay](concepts/deterministic-replay.md) |
| 0.8 | [Simulation](examples/custom-game.md#simulate-a-match), reproducible batches and interactive replay debugging |
| 0.9 | State integrity, a focused [game API](api/game-api.md), Node/browser packaging, conformance, performance checks and executable guides |
| 0.10 | Validate the public API by migrating the existing games to `defineGame()` |
| 1.0 | [Stable game-author contracts](api/contracts.md) and release candidate verification |

## 0.10: Reference games

1. [Liar’s Dice](examples/liars-dice.md) checks private rolls, public reveals,
   mixed players, seeded simulations and verified replay.
2. [Coup](examples/coup.md) adds multi-seat response windows, private exchanges
   and moves that resume after a challenge.
3. [Hanabi](examples/hanabi.md) adds hidden own cards, accumulated hint
   knowledge, team victories and rewards shared by waiting players.
4. [Poker](examples/poker.md) checks chip conservation across hands, private
   cards through a river fold, split pots, uncalled bets and hands that end
   before the first decision.
5. [Prisoner’s Dilemma](examples/prisoners-dilemma.md) checks simultaneous
   choices, replay from a sealed decision and seeded strategy tournaments.
6. [Blackjack](examples/blackjack.md) checks single-policy training, betting,
   private seat menus and carrying a bankroll and shoe between rounds.
7. [Cuttle](examples/cuttle.md) checks four variants, private response
   windows, spectators, seat replacement and rematches over WebSocket.

All six turn-based games use [SessionAEC](ai/rl-environments.md#host-a-defined-game)
for turn-based training. Blackjack also uses [SessionGym](ai/rl-environments.md#host-one-policy)
when one policy makes every decision. Prisoner’s Dilemma uses [SessionParallel](ai/rl-environments.md#host-simultaneous-rounds):
the host captures all choices before playing any, then reports one transition
per seat for the completed round.

The [migration pattern](api/migration.md#port-one-game-at-a-time) includes
fixtures from the previous game and an isolated package consumer.

The reassessment after the first three games changed two shared contracts.
RL rewards now compare two of a seat's observations, so a single seat and a
full episode earn the same rewards. Each position and its random cursor are
stored as one immutable value, which made training episodes about three
times faster.

Poker added a way to bind a policy at setup. A hand can pay out as the
blinds are posted, so a seat bound at creation must receive that result
while one joining later must not. The host also counts each visible reward
once, even when a private move leaves a waiting seat's frame unchanged.

The initial migrations showed a training cost. In a local comparison over 400
seeded hands, basic Poker took 0.89 ms per hand with `SessionAEC`, versus
0.03 ms in the standalone game. Prisoner’s Dilemma took 0.166 ms per
two-decision round versus 0.00175 ms for the old in-memory wrapper.
Blackjack went from 47.94 ms per Gym round to 0.84 ms as it moved from
many document mutations per deal to one position per decision. See
`test/BENCHMARKS.md` in the checkout for the workloads and payoff totals.

Cuttle exposed a privacy issue: listing everyone who could respond to a
Royal identified who held a Nine. The host now has a full schedule while
`observations.privateTurns` lets each seat see only its own eligibility.
Rooms can also create a match asynchronously and bind its Engine directly.
Classic Cuttle took 18.58 ms per training game versus 3.71 ms in the former
standalone wrapper, with the same decisions and rewards.

All seven migrations are complete. The cross-game benchmark now runs the
same 4,536 decisions through checked play, simulation, recording, verified
replay and training. In the Phase 7 baseline, the median game spent 41% of
training CPU samples validating and copying snapshots. Reset alone took
43% of Poker and 66% of Blackjack training time. See `test/BENCHMARKS.md`
for reproduction and measurements.

Phase 8.3 reuses seat projections and validated positions, combines setup
writes and shares the position encoding between storage and replay. In the
matched seven-game workload, throughput rose 39.4% for simulation, 38.5% for
training, 49.6% for recording and 43.8% for verified replay. Retained JS heap
per open, finished match rose by a median 1.3 KiB without recording and
5.8 KiB with it. Automerge/Wasm accounted for a median 47% of simulation
samples and 37% of training samples across the seven games.

Phase 8.4 added [memory matches](api/game-api.md#choose-a-backend)
for simulations and RL. They use the same definitions, dispatch, rules,
private observations, randomness and replay checkpoints, with a private
store that retains the current position and optional journal. Removing
undo history alone gave 1.04× simulation and 1.03× training throughput.
Memory matches reached **2.41× simulation** and **1.92× training** over
the remeasured Phase 8.3 control, with matching records and rewards in
all seven games. See `test/BENCHMARKS.md` for the matched measurements.

Phase 8.5 makes memory the default for all eight
[training environments](ai/rl-environments.md#train-in-memory) across the
seven games, including the AEC environments served by the Python bridge.
Each accepts an explicit document override. `game.create()` and
`simulateBatch()` default to document matches. Replaying a memory record
creates a verified document match. Both backends must pass the same game
and batch conformance checks before release.

## 1.0: Framework qualification

The [compatibility target](api/contracts.md) covers one definition from
setup through checked play, player sessions, simulation, training, storage
and verified replay. Phase 9 made turn selection consistent, made failed RL
transitions recoverable by resetting, and separated memory execution from
the document Engine. The [Beacon example](examples/custom-game.md) exercises
an original game outside the seven migrations.

The release check compares the installed Node and browser modules in real
Chrome, including IndexedDB recovery. The reference workloads still match
their independent decision, policy and reward hashes on both backends.
See `test/BENCHMARKS.md` in the checkout for the Phase 8.5 comparison.

The documentation now starts from [How HyperToken works](concepts/index.md),
which introduces definitions, decisions, player information, determinism,
simulation, verified replay, player interfaces and backends in that order.
Pages for the advanced Engine and the separate integrations say so.

The first stable player interfaces assume a finite, enumerable menu.
Continuous or very large action spaces need separate investigation.
Additional [modeling tools](api/model.md) and [ONNX policies](ai/onnx-export.md)
can evolve independently of the stable contracts.

## Longer-term work

- Improve documentation and examples around CRDT conflict modeling,
  authoritative projections, persistence, and bounded document growth.
- Continue hardening sync, room behavior, reconnect handling, and application
  validation through focused tests.
- Explore phase-3 wallet-to-wallet work that could address authenticated
  identity and E2E network integration; generic E2E wiring is not complete
  today.
- Keep fork, merge, persistence, and compaction behavior explicit at epoch
  boundaries.

## Explicitly provisional

Collaborative Canvas, Virtual Tabletop, and Planning Board are recipes, not
scheduled shipped products. Marketplace, privacy, and fair-shuffle features
should not be inferred from the current examples. Cuttle's authoritative server
uses a secure source of randomness and redacts private information, but
players still trust the server to follow its rules.

Changes should preserve the single `engine.dispatch()` mutation path, strict
TypeScript settings, and the Apache 2.0 licensing model.
