# Rules

Give each move one place to check whether it is legal: whose turn it is, whether the piece is available, and whether the target is allowed. Both a human client and an AI adapter should call the same game logic. Listing legal moves in the UI is useful, but the code that applies a move must still validate it before writing.

For a finite set of choices, define [player observations](../examples/custom-game.md#player-observations). The game builds the menu from the player's view so hidden cards cannot accidentally influence the options through a full-state lookup. On submission, `game:play` checks the complete command against that seat's menu for the current position.

With [`defineGame()`](../examples/custom-game.md), check the player and payload in `validate`, then return the next position from `apply`. Put required consequences such as scoring or advancing a phase in the definition's `rules`. They run on a private copy until the position settles. A rule can reject the entire move before observers see any change.

For lower-level commands, use an [action handler](../action-reference/custom-actions.md). The [Rule Engine](../architecture/rule-engine.md) can react to committed actions and dispatch further commands. Those commands have their own history and failure outcomes.
