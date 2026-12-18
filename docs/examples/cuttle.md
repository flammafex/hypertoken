# Cuttle

A Seven lets you inspect the next card and play it. In standard Cuttle you
usually get two cards to choose from. Your opponent can counter the Seven,
but only you see the choice. This example follows that decision from the
player's menu to a verified replay.

`examples/cuttle/CuttleGame.ts` defines `cuttle` once with `defineGame()`.
Classic and standard seat two players, cutthroat seats three, and team seats
four in partnerships (0 and 2 against 1 and 3). Each player races to an
individual point goal. In team play both partners win when either reaches it.

## Run it

```bash
npm run cuttle
npm run cuttle -- --variant standard  # or cutthroat or team
node examples/cuttle/web/build.js
python3 -m http.server 8000 --directory examples/cuttle/web
```

Open [localhost:8000](http://localhost:8000) for local play against the
browser bots. For online play, proxy the same-origin `/ws` endpoint to the
room server. Or use three terminals: start the server, create a room and
join with its printed code.

```bash
npm run cuttle:server       # authoritative room server
npm run cuttle:client       # create a room; copy the printed code
npm run cuttle:client -- ws://localhost:8080 ROOM-CODE
```

## Follow a private Seven

Use `examples/cuttle/CuttleGame.ts` from the checkout alongside this program.
In deal 42 player 1 has the Seven of spades. Player 0 passes, leaving
player 1 a choice between the Two of spades and Three of hearts. Playing
the Two for points puts the unchosen Three back on top of the deck.

```ts
// play-cuttle.ts
import { createHumanAdapter } from "hypertoken-monorepo";
import { cardName, cuttle } from "./examples/cuttle/CuttleGame.js";

const match = await cuttle.create({ variant: "standard" }, { seed: 42, record: true });
export let outcome: string;
try {
  const seat = createHumanAdapter(match.forPlayer("player_1"));
  const opening = seat.observe();
  const seven = opening.view.players[1].hand!.find(c => c.rank === "7")!;
  const play = opening.choices.find(c =>
    c.move.type === "oneoff" && c.move.payload.cardId === seven.id)!;
  if ((await seat.play(opening.menuId, play.index)).status !== "accepted") {
    throw new Error("Seven rejected");
  }
  await match.play("player_0", { type: "pass" });
  const choice = seat.observe();
  const cards = choice.view.sevenRevealedCards!;
  console.log(`Player 1: ${cards.map(cardName).join(", ")}`);
  if (match.observe("player_0").view.sevenRevealedCards !== null) {
    throw new Error("Opponent saw the choice");
  }
  console.log("Player 0: hidden");
  const point = choice.choices.find(c =>
    c.move.type === "point" && c.move.payload.cardId === cards[0].id)!;
  if ((await seat.play(choice.menuId, point.index)).status !== "accepted") {
    throw new Error("Point rejected");
  }

  const verified = await cuttle.replay(match.exportRecord());
  try {
    const status = verified.status();
    if (status.phase !== "playing") throw new Error("Unexpected finish");
    const points = verified.observe("player_1").view.players[1].points;
    outcome = `Verified: ${points} points, ${status.activePlayers[0]} to play.`;
    console.log(outcome);
  } finally { await verified.close(); }
} finally { await match.close(); }
```

This program acts as the host so it can check both seats. It prints
`Verified: 2 points, player_0 to play.` A real client receives only its
own menu. Keep the full position, seed and record on the host.

## Authoritative rooms

`CuttleRoomServer.ts` uses `RoomAuthoritativeServer` from
`hypertoken-monorepo/network`. Each room owns a match. `CuttleTable.ts`
uses cryptographic randomness to shuffle a validated `deckOrder` before
creation. The server ignores client seeds and deck orders. Local seeded
games instead use the historical seed-to-deal mapping.

The server binds seats to live connections. A client sends `cuttle:action`
with the current `menuId` and an `action` from its own `validActions` list.
The host looks up the typed move in that seat's menu and checks it again
at play time. Two discards in the same turn need two successive menus.
Leaving pauses play until a new joiner fills the seat. A room code does
not reserve a player's identity.

After the game, each seated client votes with `cuttle:ready` and its
current `menuId`. The last vote starts a new deal. If creation fails,
the previous match and earlier votes remain available. Membership changes,
votes and decisions are serialized within a room.

Room snapshots expose the public board and scrap pile, deck and hand counts,
and a public move log. Players receive their own hand and legal actions.
Glasses Eights reveal hands only to the player entitled to see them, and
cards inspected by a Seven are sent only to the player resolving it.
Spectators get no private hands or legal actions. The server does not send
deck order, other players' connection IDs, or raw engine action history.
In team play only opponents holding a Nine can answer a Royal.
`observations.privateTurns` keeps the complete responder list on the host.
Each responder sees only their own eligibility; passing does not name the
player in the log. Public moves can still give clues about hidden cards.

## Bots and training

For [simulation](custom-game.md#simulate-a-match), assign `cuttleBot`
from `CuttleMenu.ts` to each seat. It samples turn decisions and skips
optional Glasses peeks. The [bundled MCP server](../ai/mcp.md) runs
classic games. `CuttleAEC` uses [SessionAEC](../ai/rl-environments.md#host-a-defined-game)
with the classic 380 features and 500 slots. Draw, pass and scrap an
unplayable Seven use slots 0, 1 and 2. Other moves follow the legal menu
in order. Read the mask for each decision.

```bash
node --loader ./test/ts-esm-loader.js test/testCuttle.ts
node --loader ./test/ts-esm-loader.js test/testCuttleAuthoritative.ts
npm run test:cuttle:privacy
```

Private two-way CRDT multiplayer is retired. `crdt-client.ts` exits before
connecting. The sync, crypto and hardening tests exercise retained helpers
with test-local actions, separate from the room protocol.
