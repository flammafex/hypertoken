# Blackjack

Run from the repository root:

```bash
npm install
npm run build
npm run blackjack -- --seed 0
```

Type a bet or use `chip 5`, `undo`, `clear` and `deal`. Choose a displayed
action by name or number. `q` exits. For two players, run
`npm run blackjack:server`, `npm run blackjack:client -- Alice` and
`npm run blackjack:client -- Bob` in separate terminals.

For solo or full-table browser play:

```bash
node examples/blackjack/web/build.js
python3 -m http.server 8080 --directory examples/blackjack/web
```

Open [localhost:8080](http://localhost:8080). Rebuild the bundle after
changing the definition, card helpers, betting policies or browser entry.

## Where to start

- `BlackjackGame.ts` defines a round. `nextBlackjackRound()` creates the
  next host configuration from a settled position. `BlackjackCards.ts`
  handles card values, counts and side bets.
- `BlackjackMenu.ts` formats private menus for the CLI, the two-seat
  server and the [MCP wrapper](../../mcp/games/blackjack-mcp.ts).
  `web/blackjack-entry.js` runs the same game for both browser modes.
- `BlackjackBot.ts` chooses a legal menu index. Run
  `node dist/examples/blackjack/agents/tournament.js 100 42` to compare
  four policies on the same 100 shuffles.
- `BlackjackEnv.ts` and `BlackjackAEC.ts` use `SessionGym` and `SessionAEC`.
  `blackjackRL()` supplies the numeric policy mapping for either host.

See the [worked examples](../../docs/examples/blackjack.md) for a recorded
round, bankroll continuation and training. Run the [regressions](../../docs/TESTING.md#reference-games)
with `node test/run-all.js --filter blackjack`.
