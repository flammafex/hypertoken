# Common Patterns

This guide helps you find the right example for your game type.

## Pattern Quick Reference

| Pattern | Example | Use When |
|---------|---------|----------|
| [Two-Player Card Game](#two-player-card-game) | Cuttle, Poker | Head-to-head card games |
| [Multiplayer Networked](#multiplayer-networked) | Cuttle Web | Online play |

---

## Two-Player Card Game

**Examples:** [Cuttle](examples/cuttle.md), [Poker](examples/poker.md)

**Use when:** Building head-to-head card games with alternating turns.

Use one `defineGame()` position for the deck, both hands, the public table
and any outstanding decisions. In Cuttle the player who plays a Seven
still owns the turn, but the opponent decides whether to counter it.
The host uses `match.status()` to determine who can act next.

Give each player a [session](examples/custom-game.md#player-sessions).
The session's `observe()` returns the seat's view, status and legal moves
together. `await session.play(move)` checks the choice against the current
position. See the [private Seven walkthrough](examples/cuttle.md#follow-a-private-seven)
for a complete example with verified replay.

---

## Multiplayer Networked

**Example:** [Cuttle Web](examples/cuttle.md)

**Use when:** Building online multiplayer games.

Use an [authoritative server](networking/authoritative-server.md#host-a-defined-game)
when the host must protect hidden information. Each Cuttle room owns one
match and binds a seat to each player connection. The server sends separate
projections to players and spectators.

The client stores the `menuId` alongside the displayed choices. To play
a draw, send the following with the ID from that menu:

```json
{"cmd":"dispatch","type":"cuttle:action","payload":{"menuId":"<current menu ID>","action":"draw"}}
```

The server checks the connection and menu, submits the decision through
the seat adapter and broadcasts fresh projections. A client that receives
a stale-choice error should show the current menu and ask again.

---

## Choosing Your Pattern

```
Is it a 2-player card game?
  └─ Yes → Two-Player Card Game pattern

Is it online multiplayer?
  └─ Yes → Multiplayer Networked pattern
```

---

## Examples by Complexity

| Level | Example | Good For |
|-------|---------|----------|
| Beginner | High Card | First game |
| Intermediate | Blackjack | Cards and betting |
| Intermediate | Cuttle | Response windows and authoritative rooms |

---

## Next Steps

- [First Game Tutorial](./FIRST_GAME.md) - Build your first game
- [Extending Guide](./EXTENDING.md) - Custom actions and rules
- [Architecture Guide](./ARCHITECTURE.md) - System overview
