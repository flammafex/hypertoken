# Agents and policies

For a game created with `defineGame()`, use [`simulateMatch()`](../examples/custom-game.md#simulate-a-match)
to automate one match. Each `SimulationAgent` chooses an index from one
player's legal menu. The host submits that choice through `match.playChecked()`
and the game runs the move and its rules.

A bot in a live game can use the same [player session](../api/game-api.md#players-and-adapters)
as a human: read `session.observe()` and submit a choice with `session.play(move)`.
A policy is the bot's strategy for choosing from that observation. For training,
an [RL environment](../ai/rl-environments.md) provides numeric observations and
action masks. Keep legality and mandatory effects in the game itself so they
apply to everyone, regardless of how a move was chosen.

The Engine's [`agent:*` actions](../action-reference/agent-actions.md) maintain
the replicated `doc.agents` map. These records hold game data such as resources
or cards, not bot strategies or seat permissions.

Use [action observers](../api/engine-api.md#observe-committed-actions) for
host notifications such as logging or metrics, not to choose or validate moves.
