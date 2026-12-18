# Prisoner's Dilemma

From the repository root:

```bash
npm run prisoners-dilemma
npm run pd:tournament -- --list-strategies
npm run pd:tournament -- --seed=42 --rounds=50
npm run pd:tournament -- --strategies=titForTat,grudger,pavlov,random --verbose --export
npm run test:pd
```

The demo runs four strategies for 50 rounds per pairing. The full tournament
defaults to all 14 strategies, 100 rounds and seed 0. Each pair plays once.
`--export` writes the seed, matches and standings to `tournament-results-<timestamp>.json`.
Use the same strategy order, seed and round count to reproduce a run.

## One game, two ways to advance it

[`PrisonersDilemmaGame.ts`](PrisonersDilemmaGame.ts) defines the match.
Both players start each round with `cooperate` and `defect`. The first
commitment is visible only to its owner. The second triggers `score-round`,
which adds both payoffs and appends one letter to each seat's history.

| First / second | Cooperate | Defect |
| --- | --- | --- |
| Cooperate | 3, 3 | 0, 5 |
| Defect | 5, 0 | 1, 1 |

- **Individual decisions:** give each player `match.forPlayer(name)`.
  `simulateMatch` takes two decisions per round. A record or snapshot
  taken halfway through a round contains a private choice.
- **Parallel training:** `PrisonersDilemmaParallel.step({ player_0: 0, player_1: 1 })`
  submits both actions together. `0` cooperates and `1` defects. Always
  `await env.reset(seed)` first and `await env.close()` when finished.
  `prisonersDilemmaRL()` uses the same features and rewards for one seat.

See the [worked example](../../docs/examples/prisoners-dilemma.md) for
session play, replay, custom payoffs and a parallel episode.

## Add a strategy

`runTournament` accepts named simulation agents. Each receives a frozen
seat observation and a callback-scoped random stream. Return an index in
`legalMoves`. For example, cooperate unless the opponent defected last
round, then forgive half the time:

```ts
import { runTournament, STRATEGIES, type PDStrategy } from "./index.js";

const forgiving: PDStrategy = {
  name: "Forgiving",
  choose({ view, legalMoves }, random) {
    const opponent = view.history[1 - view.seat];
    const retaliate = opponent.endsWith("D") && random.next() < 0.5;
    return legalMoves.findIndex(m => m.type === (retaliate ? "defect" : "cooperate"));
  },
};
const results = await runTournament([forgiving, STRATEGIES.random, STRATEGIES.titForTat], {
  rounds: 100, seed: 42,
});
console.table(results.standings);
```

The tournament starts match `i` with `(seed + i) >>> 0` and gives that same
number to `simulateMatch` as `agentSeed`. The simulator derives an independent
stream for each name. The game itself makes no random draws.
