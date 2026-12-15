# Architecture

`core/index.ts` exports the [game API](../api/game-api.md) for Node.js and
the browser build. `engine/GameDefinition.ts` compiles the definition and
coordinates moves through [Engine dispatch](engine.md). HyperToken owns game
randomness, player projections, simulation and replay verification. The
[Chronicle](chronicle.md) uses Automerge to store, serialize, branch and sync
the document.

The [advanced package imports](../api/index.md#package-imports) expose the
Engine, storage, network and service interfaces.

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
