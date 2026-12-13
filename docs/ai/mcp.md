# Play over MCP

The bundled Model Context Protocol (MCP) server lets an LLM client play Blackjack or Cuttle over standard input and output. For a game written with `defineGame()`, [serve one player session](#serve-a-player-session) from your own host.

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
| [Blackjack](../examples/blackjack.md) | `blackjack_new_game` deals a hand against the dealer. Use `blackjack_hit`, `blackjack_stand`, and `blackjack_state`. This adapter does not expose betting, doubling, or splitting tools. |
| [Cuttle](../examples/cuttle.md) | `cuttle_new_game` starts classic two-player Cuttle against a bot that picks random legal actions. Call `cuttle_list_actions`, then pass an integer `index` from the current zero-based menu to `cuttle_pick_action`. Use `cuttle_state` for the current player view. |

`list_games` lists the two adapters. Clients that support MCP resources can read the active game's text state at `hypertoken://game/state` or its tool-move notes at `hypertoken://game/history`. That history is not a saved action log. Games are kept in process and are not shared with terminal or web clients. Start a new game if you switch examples, restart the server, or leave it idle long enough for the session to expire.

## Serve a player session

Create a server for one seat of a live match. For example, given the
[auction definition](../examples/custom-game.md#player-observations), put
this in your server entry point and have your client launch it. Reserve
standard output for the transport.

```ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createPlayerMcpServer } from "hypertoken-monorepo/mcp/PlayerServer.js";

const shared = await auction.create();
const server = createPlayerMcpServer(shared.forPlayer("Bo"), (move, { view }) =>
  `Bid ${view.hand[move.payload.slot]}`);
await server.connect(new StdioServerTransport());
```

The host drives the other seats on `shared`. The client has two tools:

1. `game_observe` takes no arguments. It returns Bo's view, public status,
   and numbered choices. An empty menu means wait or check for `finished`.
2. `game_play` takes exactly `menuId` and `index` from that result. For
   example, `{"menuId":1,"index":0}` chooses the first command on menu 1.
   The result is a player move outcome. On rejection or failure `isError`
   is true. Read again before choosing another move.

Each response includes the same data as JSON text and `structuredContent`.
For an existing tool router, `createMcpAdapter(session, label?)` from the
package root provides `listTools()` and `callTool(name, args)` directly.
Keep the adapter attached to the seat across calls. See the
[mixed-player example](../examples/custom-game.md#player-adapters).
