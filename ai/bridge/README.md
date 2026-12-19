# HyperToken environment bridge

Start from the repository root with `npm run bridge -- --env blackjack --agents 2`, or use the installed CLI: `hypertoken bridge --help`. The bridge serves one game configuration per server and a separate turn-based environment per WebSocket connection.

Supported environment names are `blackjack`, `poker`, `hanabi`, `coup`, `cuttle`, and `liars-dice` (`liarsdice` is an alias). Examples:

```bash
npm run bridge -- --env poker --rich --extended --shaped
npm run bridge -- --env hanabi --players 4 --port 9998
npm run bridge -- --env liars-dice --players 3 --dice 4
```

Training episodes use `memory` by default. Pass `--backend document` on the command line or `envOptions: { backend: "document" }` to `EnvServer` for document-backed episodes on every connection.

By default the server listens on `127.0.0.1:9999`. `/health` and `/ready` are HTTP endpoints; use a WebSocket for game commands. Use `--api-token` or `HYPERTOKEN_API_KEY` to require `X-API-Token` or `?token=...`. Deploy behind a trusted TLS proxy if access extends beyond loopback. An authenticated client controls the entire episode, including querying every seat. `--no-rate-limit` is for trusted local training only.

The newline-free JSON request/response objects are documented in the [bridge guide](../../docs/ai/python-bridge.md) and typed in [`protocol.ts`](protocol.ts). Environment factories are registered in [`server.ts`](server.ts); the public `EnvServer` API supports `start()`, `stop()`, and an actual bound `port` (including `port: 0`).
