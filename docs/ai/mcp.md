# Play over MCP

The bundled Model Context Protocol (MCP) server lets an LLM client play Blackjack or Cuttle over standard input and output. It is a separate integration, not part of the stable 1.0 game API; see [framework contracts](../api/contracts.md). For a game written with `defineGame()`, [serve one player session](#serve-a-player-session) from your own host.

## Connect a client

Run `npm install` from the repository root. The launch command is `npm run mcp`; when a client launches the stdio server, pass `--silent` so npm does not print its script banner to the protocol stream. For a client that accepts an `mcpServers` configuration:

```json
{
  "mcpServers": {
    "hypertoken": {
      "command": "npm",
      "args": ["--prefix", "/absolute/path/to/hypertoken", "run", "--silent", "mcp"]
    }
  }
}
```

Replace the path with your checkout. Make sure the client can find `npm` on its PATH. If using a built checkout, `node /absolute/path/to/hypertoken/dist/cli/index.js mcp` is another launch command. The server waits for MCP messages, so starting it by hand does not open a game prompt.

## Play a game

Ask the model, “Use the HyperToken tools to play a hand of Blackjack,” or, “Start a classic game of Cuttle and pick your own moves.”

| Game | Tools and play |
| --- | --- |
| [Blackjack](../examples/blackjack.md) | `blackjack_new_game` deals a fresh round with a bet of 10. Read `blackjack_state`, then call `blackjack_play` with a displayed `action`: `hit`, `stand`, `double`, `split`, `surrender`, `insurance` or `decline`. `blackjack_hit` and `blackjack_stand` are shortcuts. |
| [Cuttle](../examples/cuttle.md) | `cuttle_new_game` starts classic two-player Cuttle against a random bot. `cuttle_state` shows your seat. Call `cuttle_list_actions`, then send its `menuId` and a zero-based `index` to `cuttle_pick_action`. |

For example, the first choice under `Menu 3` is `{"menuId":3,"index":0}`.
Wait for the reply before choosing again. A counter or discard may require
another choice in the same turn. If the tool reports a stale menu, call
`cuttle_list_actions` again.

`list_games` lists the two adapters. Clients that support MCP resources can read the active game's text state at `hypertoken://game/state` or its tool-move notes at `hypertoken://game/history`. That history is not a saved action log. Games are kept in process and are not shared with terminal or web clients. Start a new game if you switch examples, restart the server, or leave it idle long enough for the session to expire.

## Serve a player session

Create a server for one seat of a live match. In a separate project, add
the transport dependency with `npm install @modelcontextprotocol/sdk@1 zod`.
Save `server.ts` next to the [auction definition](../examples/custom-game.md#player-observations)
and [compile it](../examples/custom-game.md#run-the-typescript-examples).
Have your client launch `node` with the absolute path to `out/server.js`.
Reserve standard output for the transport.

```ts
// server.ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPlayerMcpServer } from "hypertoken-monorepo/mcp";
import { auction } from "./auction.js";

const shared = await auction.create();
await shared.play("Ada", { type: "bid", payload: { slot: 0 } });
await shared.play("Cy", { type: "bid", payload: { slot: 0 } });
const server = createPlayerMcpServer(shared.forPlayer("Bo"), (move, { view }) =>
  `Bid ${view.hand[move.payload.slot]}`);
await server.connect(new StdioServerTransport());
```

The host has already played Ada's and Cy's bids. The client controls Bo
through two tools:

1. `game_observe` takes no arguments. It returns Bo's view, seat status,
   and numbered choices. An empty menu means wait or check for `finished`.
2. `game_play` takes exactly `menuId` and `index` from that result. For
   example, `{"menuId":1,"index":0}` chooses the first command on menu 1.
   The result is a player move outcome. On rejection or failure `isError`
   is true. Read again before choosing another move. After Bo's bid,
   `game_observe` shows the winner and an empty menu.

Each response includes the same data as JSON text and `structuredContent`.
For an existing tool router, `createMcpAdapter(session, label?)` from the
package root provides `listTools()` and `callTool(name, args)` directly.
For TypeScript clients, check `isError` before reading `structuredContent`.
On success, `game_observe` returns a typed player menu and `game_play`
returns `{ status: "accepted" }`. Failures carry a sanitized outcome or a
tool argument error.
Keep the adapter attached to the seat across calls. See the
[mixed-player example](../examples/custom-game.md#player-adapters).
