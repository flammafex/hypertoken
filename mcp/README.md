# HyperToken MCP Server

Play HyperToken games through any MCP-compatible LLM client. The server is a
separate integration: it is not part of the stable 1.0 game API. The
[Play over MCP guide](../docs/ai/mcp.md) is the authoritative reference for
launching the server and configuring clients.

## What is MCP?

Model Context Protocol (MCP) is Anthropic's open standard for connecting AI models to tools and data sources. This server exposes HyperToken games as MCP tools, allowing LLMs to play games via tool calling.

```
+----------------+      MCP Protocol      +----------------+
|                | ---------------------> |                |
|   Claude/LLM   |   tools/resources/     |   HyperToken   |
|                | <--------------------- |   MCP Server   |
+----------------+        prompts         +----------------+
                                                  |
                                                  v
                                           +----------------+
                                           |   HyperToken   |
                                           |  Game Engine   |
                                           +----------------+
```

## Launch

The server is a stdio process that waits for MCP messages, so starting it by
hand shows no game prompt. From a checkout after `npm install`:

```bash
npm --prefix /absolute/path/to/hypertoken run --silent mcp
```

`--silent` keeps npm's banner off the protocol stream. The installed
`hypertoken mcp` bin from package `hypertoken-monorepo` launches the same
server. For a client configuration example, see
[connect a client](../docs/ai/mcp.md#connect-a-client).

## Usage

In Claude, you can now:

- "Let's play blackjack!"
- "Start a cuttle game"
- "What games can we play?"

Claude will use the HyperToken tools to play games with you.

## Available Tools

### Blackjack

The wrapper creates a round of the same [Blackjack](../docs/examples/blackjack.md)
definition as the other clients. It formats the `Player` seat's menu and
submits the displayed choice through `createMcpAdapter`. Starting a new
game or evicting the session closes the previous match.

| Tool | Description |
|------|-------------|
| `blackjack_new_game` | Start a new hand |
| `blackjack_play` | Pass an `action` from the current menu: `hit`, `stand`, `split`, `double`, `surrender`, `insurance` or `decline` |
| `blackjack_hit` | Take another card |
| `blackjack_stand` | Keep your hand, dealer plays |
| `blackjack_state` | See current game state |

### Cuttle

Call `cuttle_list_actions` to see your legal actions. To pick the first
choice under `Menu 3`, call `cuttle_pick_action` with
`{"menuId":3,"index":0}`. Wait for the response. The random bot plays until
you have another decision or the game ends. Use the new menu for each
decision, including counters and discards. A stale or overlapping choice
returns a tool error.

Only the 2-player `classic` variant is supported in the MCP wrapper.

| Tool | Description |
|------|-------------|
| `cuttle_new_game` | Start a new game (optional `variant` arg; only `classic` supported) |
| `cuttle_list_actions` | List your available actions as a numbered menu |
| `cuttle_pick_action` | Submit the current `menuId` and a zero-based `index` |
| `cuttle_state` | See your seat's view and menu |

### General

| Tool | Description |
|------|-------------|
| `list_games` | List available games |

## Resources

The server provides read-only resources:

| URI | Description |
|-----|-------------|
| `hypertoken://game/state` | Current game state |
| `hypertoken://game/history` | History of moves |

## Prompts

Pre-built conversation starters:

| Prompt | Description |
|--------|-------------|
| `play_blackjack` | Play with strategic advice |
| `play_cuttle` | Play with strategy tips |
| `teach_game` | Learn how to play (accepts `game` argument: `blackjack` or `cuttle`) |

## Game Rules

### Blackjack

- Goal: Get closer to 21 than the dealer without going over
- Number cards are worth their face value
- Face cards (J, Q, K) are worth 10
- Aces are worth 11 or 1 (automatically adjusted)
- Hit: Take another card
- Stand: Keep your hand, dealer must draw to 17

### Cuttle (classic, 2-player)

- Goal: Be first to accumulate 21+ points in point cards (A=1, 2-10 face value)
- On your turn: draw a card, pass (only if deck empty), or play a card
- Cards can be played as: point card, one-off effect, permanent, or scuttle
- One-offs: A (wipe points), 2 (destroy permanent / counter), 3 (recur from scrap),
  4 (opponent discards 2), 5 (draw 2), 6 (wipe permanents), 7 (draw & must play),
  9 (bounce a permanent)
- Permanents: 8 (glasses — see opponent's hand), J (steal a point card),
  Q (protect your other cards), K (reduce your point goal: 21 → 14 → 10 → 7 → 5)
- Scuttle: use a higher card to destroy an opponent's point card (both go to scrap)
- 3 consecutive passes (when deck is empty) = draw

## Architecture

```
mcp/
├── index.ts              # Package entry: createMcpAdapter, createPlayerMcpServer
├── PlayerTools.ts        # Transport-independent game_observe and game_play handlers
├── PlayerServer.ts       # MCP server for one player session
├── games/
│   ├── blackjack-mcp.ts  # Blackjack wrapper (examples/blackjack/BlackjackGame.ts)
│   └── cuttle-mcp.ts     # Cuttle wrapper (examples/cuttle/CuttleGame.ts)
└── README.md             # This file
```

The server entrypoint lives at `cli/commands/mcp.ts`, launched via `npm run mcp`.
It registers the two wrappers below and the `list_games`, resource and prompt
handlers.

- `BlackjackMCPGame` owns a `blackjack` match and exposes only its seat menu.
- `CuttleMCPGame` owns a `cuttle` match and uses `createMcpAdapter` for
  `player_0`. The bot acts through its own `player_1` session.

## Development

### Add a game

1. Create a wrapper in `mcp/games/` that owns a match from your definition and
   binds one seat with `createMcpAdapter`, as `blackjack-mcp.ts` and
   `cuttle-mcp.ts` do:

   ```ts
   import { createMcpAdapter } from "hypertoken-monorepo";

   const match = await game.create({}, { seed });
   const adapter = createMcpAdapter(match.forPlayer("Player"));
   const observed = await adapter.callTool("game_observe");
   if (observed.isError) throw new Error("Unable to read this seat");
   ```

   The adapter's tools are `game_observe` and `game_play`. Your wrapper maps
   its own tool names to those menu choices.

2. Register it in `cli/commands/mcp.ts`: add tool definitions to the
   `ListToolsRequestSchema` handler, route the calls in the
   `CallToolRequestSchema` handler, create the session in `getOrCreateSession()`,
   and add the wrapper to the `GameSession.game` union.

3. To serve one seat of your own defined game without this server, use
   `createPlayerMcpServer(session, label?)` from `hypertoken-monorepo/mcp`. See
   [serve a player session](../docs/ai/mcp.md#serve-a-player-session).

4. Update this README and the [MCP guide](../docs/ai/mcp.md) with the new
   game's tools and rules.

### Test with the MCP Inspector

The [MCP Inspector](https://www.npmjs.com/package/@modelcontextprotocol/inspector)
(`@modelcontextprotocol/inspector`) runs a server command for you to test:

```bash
npx @modelcontextprotocol/inspector npm --prefix /absolute/path/to/hypertoken run --silent mcp
```

## Troubleshooting

### Server won't start

- Ensure all dependencies are installed: `npm install`
- Check that the command in your client configuration uses an absolute checkout path
- Try running the launch command manually to see error messages

### Tools not showing in the client

- Restart the client after configuration changes
- Verify the config JSON is valid
- Check the client's MCP logs for connection errors

### Game state resets unexpectedly

- Each tool call that specifies a different game type creates a new session
- Use `*_state` tools to check current state without affecting the game
