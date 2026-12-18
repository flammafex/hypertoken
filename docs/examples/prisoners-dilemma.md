# Prisoner’s Dilemma

Two players choose to cooperate or defect. Both choices stay private until
the second player commits. The same `prisonersDilemma` definition runs the
strategy tournament, individual player sessions and parallel training.

```bash
npm run prisoners-dilemma
npm run pd:tournament -- --seed=42 --rounds=50
npm run pd:tournament -- --list-strategies
```

In the four-strategy demo, Always Defect wins with 358 points. With
all 14 strategies and the seed and round count above, Soft Majority
wins with 1,794 points despite winning only one of its 13 matches.
Standings rank total points, so mutually profitable ties matter.

## Follow a sealed choice

Save `play-dilemma.ts` at the root of a [checkout](../quick-start.md#set-up-a-checkout)
and run `npx tsx play-dilemma.ts`. In a [separate ESM project](../quick-start.md#install-in-a-separate-project),
copy `PrisonersDilemmaGame.ts` and `strategies.ts` under
`examples/prisoners-dilemma/` and [compile the example](custom-game.md#run-the-typescript-examples).

```ts
// play-dilemma.ts
import { createHumanAdapter, simulateMatch } from "hypertoken-monorepo";
import { prisonersDilemma } from "./examples/prisoners-dilemma/PrisonersDilemmaGame.js";
import { STRATEGIES } from "./examples/prisoners-dilemma/strategies.js";

async function play() {
  const match = await prisonersDilemma.create(
    { agentNames: ["Ada", "Bo"], maxRounds: 2 }, { seed: 42, record: true },
  );
  try {
    const bo = createHumanAdapter(match.forPlayer("Bo"));
    const menu = bo.observe();
    const choice = await bo.play(menu.menuId, 1); // Defect
    if (choice.status !== "accepted") throw new Error(choice.status);

    const ada = match.forPlayer("Ada").observe();
    if (ada.view.choice !== null || ada.view.history[1] !== "") throw new Error("Early reveal");
    console.log(ada.legalMoves.map(move => move.type).join(", "));
    const result = await simulateMatch(match, {
      agents: { Ada: STRATEGIES.titForTat.choose, Bo: STRATEGIES.alwaysDefect.choose },
      maxDecisions: 3,
    });
    if (result.status !== "finished") throw new Error(result.status);
    const replay = await prisonersDilemma.replay(match.exportRecord());
    try {
      const { history, scores } = replay.observe("Ada").view;
      return `Ada ${history[0]}: ${scores[0]}, Bo ${history[1]}: ${scores[1]}`;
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

Ada still has both choices, `cooperate, defect`. Tit for Tat cooperates
first. Bo earns 5 and Ada earns 0. Next round Ada copies Bo's **previous**
defection, so they earn 1 each. Replay prints `Ada CD: 1, Bo DD: 6`.
The history strings are in `agentNames` order, regardless of who went first.

- At a round boundary both seats are active. Once Bo commits, only Ada
  can act. Bo sees his own `view.choice`; Ada can tell he has acted, but
  cannot see which move he chose. Refresh a previously opened adapter menu
  when the list of active players changes.
- The `score-round` rule reveals both moves, updates both scores and
  clears the choices in the second decision. An equal final score gives
  `winners: []`. The host's [record](../concepts/deterministic-replay.md)
  contains **two decisions per round**, including the sealed move. Keep
  it private. Give a human, [MCP client](../ai/mcp.md#serve-a-player-session)
  or policy only its own bound session.
- To change scoring, supply `payoffs` with `CC`, `CD`, `DC` and `DD`
  entries. Each has numeric `p1` and `p2` awards for the first and second
  seats. By default mutual cooperation pays 3 each, mutual defection 1 each,
  and a lone defector takes 5 while the cooperator gets 0.

## Train both seats

Use `PrisonersDilemmaParallel` in TypeScript. The [Python bridge](../ai/python-bridge.md)
serves turn-based games. For this example, also copy `PrisonersDilemmaParallel.ts`
into the game folder.

```ts
// train-dilemma.ts
import { PrisonersDilemmaParallel } from "./examples/prisoners-dilemma/PrisonersDilemmaParallel.js";

const env = new PrisonersDilemmaParallel({ agentNames: ["Ada", "Bo"], maxRounds: 1 });
try {
  await env.reset(42);
  const result = await env.step({ Ada: 1, Bo: 0 });
  console.log(`Rewards: ${result.rewards.Ada}, ${result.rewards.Bo}`);
  console.log(`Bo sees: ${result.observations.Bo.join(", ")}`);
} finally {
  await env.close();
}
```

One [parallel step](../ai/rl-environments.md#host-simultaneous-rounds) takes
one action per seat: `0` cooperates, `1` defects. The rewards are `5, 0`.
Bo sees `0, 1, 0, 1, 1`: own and opposing last actions, own and opposing
normalized scores, then the fraction of rounds completed. Both last actions
start at `0.5`. Terminal masks are empty of legal actions and `env.agents`
is empty. `getHistory()` and `getStatistics()` read completed rounds.

For a single seat, pass `prisonersDilemmaRL()` to `createRLAdapter`.
It awards the payoffs of all rounds completed since the previous frame.
A pending choice by itself earns nothing.
