# Hanabi

One [`defineGame()` definition](HanabiGame.ts) runs player sessions,
simulations, the training environment and verified replay. See the
[worked example](../../docs/examples/hanabi.md) to follow a hint through a
draw, or the [migration steps](../../docs/api/migration.md#port-one-game-at-a-time)
for your own game.

## Rules

Two to five players hold five cards each, or four cards with four or more
players. You see every hand except your own. The team builds one firework
per color from 1 to 5. The deck has three 1s, two each of 2–4 and one 5 per
color.

On your turn, do one of the following:

- **Hint:** spend one of eight information tokens. Name a color or number
  present in a teammate's hand. Every matching card is marked; the others
  record that they are not that value.
- **Discard:** return a token. You can't discard with all eight available.
- **Play:** the next number for its color scores one point. Completing a
  firework returns a token. A misplay costs one of three lives.

You draw after playing or discarding. Play ends at 25 points, on the third
misplay, or after a final round. The draw that empties the deck counts as
the first turn of that round. Every player wins at 25; other finishes have
no winners and a team score.

## Train

```bash
npm run bridge -- --env hanabi --players 3
```

`HanabiAEC` hosts one match per episode. `hanabiRL({ numPlayers })` encodes
one seat for `createRLAdapter`, and `hanabiActionId` maps a legal move to its
policy slot. Both keep the previous layout: 171 to 274 features and 20 to 48
actions, depending on table size. Every player earns each point, including
points scored between its own turns. See the [guide](../../docs/examples/hanabi.md#train-a-cooperative-policy).

## Files

- [`HanabiGame.ts`](HanabiGame.ts) owns setup, the seat projection, the
  legal menu, all three moves and public status. Pass the match seed
  separately from setup options.
- [`HanabiAEC.ts`](HanabiAEC.ts) exports the training encoding, the stable
  action mapping and `HanabiAEC`.
- `test/testHanabi.ts` compares the game with traces from the previous
  implementation and checks privacy, continuation, replay and simulations.
