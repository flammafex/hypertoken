# Examples

Pick a game to play in the terminal or browser, hand to an LLM, or use for agent training. Not every example offers every play mode.

| Example | Human play or demo | AI interface |
| --- | --- | --- |
| [Blackjack](blackjack.md) | Terminal and browser | MCP, Gym, AEC |
| [Cuttle](cuttle.md) | Terminal and browser; authoritative multiplayer with per-player views | MCP (classic), AEC |
| [Poker](poker.md) | Heads-up Texas Hold’em against a bot in the terminal | AEC |
| [Hanabi](hanabi.md) | — | AEC for cooperative card play |
| [Coup](coup.md) | — | AEC for bluffing and challenges |
| [Liar’s Dice](liars-dice.md) | Browser against 1–5 bots | Per-seat MCP and RL adapters, AEC, seeded simulation and replay |
| [Prisoner’s Dilemma](prisoners-dilemma.md) | Demo and strategy tournament | Parallel environment in TypeScript |

[MCP](../ai/mcp.md) exposes moves as tools. AEC (agent-environment cycle) is the turn-based [RL interface](../ai/rl-environments.md); all six AEC environments can also run through the [Python bridge](../ai/python-bridge.md).

## Build your own

[Liar’s Dice](liars-dice.md) shows how to [port an existing game](../api/migration.md#port-one-game-at-a-time)
so a browser, bots and a training environment all use one definition.

The [TypeScript tutorial](custom-game.md) uses a stone-taking game to teach
move validation and scoring, then a three-seat auction to teach private
views, mixed players and simulations. [Test the auction](../testing-games.md)
by comparing what Bo sees after two different bids by Ada.

[Collaborative Canvas](collaborative-canvas.md), [Virtual Tabletop](virtual-tabletop.md), and [Planning Board](planning-board.md) are design recipes, not shipped games.
