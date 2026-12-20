# Examples

Pick a game to play in the terminal or browser, hand to an LLM, or use for agent training. Not every example offers every play mode.

| Example | Human play or demo | AI interface |
| --- | --- | --- |
| [Blackjack](blackjack.md) | Terminal, two-seat server and browser | MCP, Gym, AEC, simulation, replay and bankroll continuation |
| [Cuttle](cuttle.md) | Terminal and browser, local or in [authoritative rooms](cuttle.md#authoritative-rooms) | Classic MCP and AEC, seeded simulation and replay in four variants |
| [Poker](poker.md) | Heads-up Hold’em against a bot in the terminal or browser | Per-seat MCP and RL adapters, AEC with chip rewards, seeded simulation and replay |
| [Hanabi](hanabi.md) | Seat sessions in TypeScript | Per-seat MCP and RL adapters, AEC with shared rewards, seeded simulation and replay |
| [Coup](coup.md) | [Ouster](coup.md#play-in-the-browser), the Coup browser app, against 1–5 bots | Per-seat MCP and RL adapters, AEC, seeded simulation and replay |
| [Liar’s Dice](liars-dice.md) | Browser against 1–5 bots | Per-seat MCP and RL adapters, AEC, seeded simulation and replay |
| [Prisoner’s Dilemma](prisoners-dilemma.md) | Demo and seeded tournament with 14 strategies | Per-seat MCP and RL adapters, simultaneous rounds in TypeScript, simulation and replay |

[MCP](../ai/mcp.md) exposes moves as tools. AEC (agent-environment cycle) is the turn-based [RL interface](../ai/rl-environments.md); all six AEC environments can also run through the [Python bridge](../ai/python-bridge.md).

## Build your own

All seven reference games show
how to [port an existing game](../api/migration.md#port-one-game-at-a-time)
so player adapters, simulations and training share one definition. Start
with [Liar’s Dice](liars-dice.md) for private rolls and public reveals, Coup for
[response windows](coup.md#response-windows) where several players can act,
Hanabi for [hints and shared rewards](hanabi.md#what-a-seat-can-see),
Poker for [settlement and carrying stacks across hands](poker.md#follow-a-short-all-in-call),
Prisoner’s Dilemma for [sealed choices](prisoners-dilemma.md#follow-a-sealed-choice),
Blackjack for [single-policy episodes](blackjack.md#train-one-policy),
or Cuttle for [private choices in multiplayer](cuttle.md#follow-a-private-seven).

The [TypeScript tutorial](custom-game.md) uses a stone-taking game to teach
move validation and scoring, then a three-seat auction to teach private
views, mixed players and simulations. [Test the auction](../testing-games.md)
by comparing what Bo sees after two different bids by Ada.

[Collaborative Canvas](collaborative-canvas.md), [Virtual Tabletop](virtual-tabletop.md), and [Planning Board](planning-board.md) are design recipes, not shipped games.
