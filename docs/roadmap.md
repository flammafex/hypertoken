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
| 1.0 | Stable game-author contracts after release candidate verification |

## 0.10: Reference games

1. [Liar’s Dice](examples/liars-dice.md) checks private rolls, public reveals,
   mixed players, seeded simulations and verified replay.
2. [Coup](examples/coup.md) adds multi-seat response windows, private exchanges
   and moves that resume after a challenge.
3. [Hanabi](examples/hanabi.md) adds hidden own cards, accumulated hint
   knowledge, team victories and rewards shared by waiting players.

All three use [SessionAEC](ai/rl-environments.md#host-a-defined-game) for training.

The [migration pattern](api/migration.md#port-one-game-at-a-time) includes
fixtures from the previous game and an isolated package consumer.

Before Poker, Prisoner’s Dilemma, Blackjack and Cuttle, reassess the
framework using these three games. Repeated adapter or rules work across
games is evidence for a shared API change. Each accepted move also writes
its position into the game document. In Hanabi that write is the largest
cost in a training step, so storage is part of the review.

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
