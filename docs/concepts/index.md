# Concepts

Start with the pieces on the table, where they go, who can move them, and what makes a move legal. Write that logic independently of how a player sees the game or decides what to do.

| Concept | Question answered |
| --- | --- |
| [Tokens](tokens.md) | How do I represent cards, counters, and pieces? |
| [Stacks](stacks.md) | How do I model a deck or pile? What if a shoe or draw pool combines several stacks? |
| [Spaces](spaces.md) | Where do pieces go on the board or table? |
| [Actions](actions.md) | How does a move change the game? |
| [Agents and policies](agents.md) | Who proposes a move, and how can the Engine react? |
| [Rules](rules.md) | Where do I check legal moves and trigger follow-up effects? |

For the underlying state and how it is saved or shared, see [game state (Automerge)](crdt-state.md) under **Advanced: state, sync & multiplayer**.
