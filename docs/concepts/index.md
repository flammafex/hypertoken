# Concepts

## From definition to decision

1. **Definition.** [`defineGame()`](../api/game-api.md) describes setup,
   moves and rules. Reuse it for every match.
2. **Match.** The host calls `game.create()` and owns the full position,
   [random stream](../examples/custom-game.md#managed-randomness) and optional recording.
3. **Seat.** A [player session](../examples/custom-game.md#player-sessions)
   exposes one player's view, seat-specific status and legal commands. A human,
   model or policy chooses from that menu.
4. **Move.** The host checks the command again, runs the move and its
   [rules](rules.md), and commits the complete result. An accepted move is
   one decision, even when several rules fire.
5. **Continuation.** [Save or fork](../examples/custom-game.md#continue-a-match)
   to keep playing. [Replay a record](deterministic-replay.md) to verify the
   decisions that led to that position.

## Engine building blocks

For lower-level control, the [Engine](../api/engine-api.md) coordinates
these components on one game document:

| Concept | Question answered |
| --- | --- |
| [Tokens](tokens.md) | How do I represent cards, counters, and pieces? |
| [Stacks](stacks.md) | How do I model a deck or pile? What if a shoe or draw pool combines several stacks? |
| [Spaces](spaces.md) | Where do pieces go on the board or table? |
| [Actions](actions.md) | How does a move change the game? |
| [Agents and policies](agents.md) | Who proposes a move, and how can the Engine react? |
| [Rules](rules.md) | Where do I check legal moves and trigger follow-up effects? |

For the underlying state and how it is saved or shared, see [game state (Automerge)](crdt-state.md) under **Advanced: state, sync & multiplayer**.
