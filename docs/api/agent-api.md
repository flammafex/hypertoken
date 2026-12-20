# Agent API

For a game built with [`defineGame()`](game-api.md), an agent chooses a move
from the same observation and legal menu as a human. The host checks and
applies the move; the agent does not need an Engine.

## Simulation agents

Import `SimulationAgent` and `simulateMatch` from `hypertoken-monorepo`.
A `SimulationAgent<View, Moves>` receives a frozen `PlayerObservation<View, Moves>`
and a scoped `GameRandom` stream. Return a zero-based index in
`observation.legalMoves` or a promise for that index. For example:

```ts
import type { SimulationAgent } from "hypertoken-monorepo";

type View = { remaining: number };
type Moves = { take: { count: number }; pass: void };

const randomMove: SimulationAgent<View, Moves> = ({ legalMoves }, random) =>
  random.int(legalMoves.length);
```

Pass agents to `simulateMatch(match, { agents, maxDecisions, agentSeed })`
in a table keyed by seat ID. The simulator calls an agent for an eligible
seat with a nonempty menu and submits its choice through checked play.
See [simulate a match](../examples/custom-game.md#simulate-a-match).

## Live seats and registry records

For a live bot, bind `match.forPlayer(id)` on the host. Give the bot only the
resulting [player session](game-api.md#players-and-adapters): read
`session.observe()`, then submit a move with `await session.play(move)`.
Use `match.playChecked(id, move)` when the host needs full diagnostics.

The [registry's `agent:*` actions](../action-reference/agent-actions.md)
are still available for advanced document workflows. They store player records,
resources and tokens in `doc.agents`; they do not create player sessions or
choose moves. See [migration](migration.md#replace-legacy-agents-and-policies)
if you previously used the `Agent` wrapper.
