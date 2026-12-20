# Architecture

`core/index.ts` exports the [game API](../api/game-api.md) for Node.js and
the browser build. `engine/GameDefinition.ts` compiles the definition.
Both [backends](../api/game-api.md#choose-a-backend) share checked dispatch
and decision resolution. HyperToken owns game randomness, player projections,
simulation and semantic replay verification. On the document backend the
[Engine](engine.md) hosts a [Chronicle](chronicle.md), which uses Automerge
to store, serialize, branch and sync the document. Memory episodes keep the
position, cursor and optional journal directly, without an Engine.

See the [framework contracts](../api/contracts.md) for the boundary between
the game API and optional services.

| Area | Source responsibility |
| --- | --- |
| `core/` | Game document (`Chronicle`), immutable tokens, containers, events, sync manager, and storage contracts. |
| `engine/` | Game definitions, player sessions, simulation, replay, dispatch, rules, history, persistence, fork/merge and network coordination. |
| `network/` | WebSocket/WebRTC peer transports, relay and authoritative server implementations, and message encoding. |
| `core/storage/` | Memory, filesystem, and IndexedDB adapters. |
| `core/browser/` | esbuild browser bundling, shims, and Automerge WASM packaging. |
| `ai/` | Gym- and PettingZoo-style interfaces, ONNX inference, WebSocket bridge, and Python package. |
| `mcp/` | Player tools and single-seat server, plus Blackjack and Cuttle adapters for `cli/commands/mcp.ts`. |
| `examples/` | Seven games with terminal, browser, MCP, or RL entry points depending on the example. |
