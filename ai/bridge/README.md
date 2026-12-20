# HyperToken environment bridge

The bridge serves one game configuration per server, with a separate
turn-based environment for each WebSocket connection. It is a separate
integration, not part of the stable 1.0 game API. The
[Python bridge guide](../../docs/ai/python-bridge.md) is the authoritative
reference for the protocol, training and deployment.

From the repository root:

```bash
npm run bridge -- --env blackjack --agents 2
hypertoken bridge --help        # installed CLI
```

Supported environment names are `blackjack`, `poker`, `hanabi`, `coup`,
`cuttle`, and `liars-dice` (`liarsdice` is an alias). Game-specific flags
include `--players` (Hanabi, Coup, Liar's Dice), `--dice` (Liar's Dice) and
`--rich`, `--extended` and `--shaped` (Poker).

| Option | Default | Notes |
| --- | --- | --- |
| `--env`, `-e` | `blackjack` | Environment name, as above |
| `--port`, `-p` | `9999` | Use `0` to choose a free port programmatically |
| `--host` | `127.0.0.1` | Bind address |
| `--backend` | `memory` | `memory` or `document`, for every connection |
| `--api-token`, `--token` | none | Or set `HYPERTOKEN_API_KEY` |
| `--max-connections`, `--max-conn` | `10` | Concurrent WebSocket connections |
| `--no-rate-limit` | rate limit on | For trusted local training only |

An API token is sent as an `X-API-Token` header or a `?token=...` query
parameter. `/health` and `/ready` are HTTP endpoints; game commands use a
WebSocket. Deploy behind a trusted TLS proxy if access extends beyond loopback.
An authenticated client controls the whole episode, including every seat.

Environment factories are registered in [`server.ts`](server.ts). The command
types are in [`protocol.ts`](protocol.ts). The public `EnvServer` class exposes
`start()`, `stop()` and the bound `port`.
