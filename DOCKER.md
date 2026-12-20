# HyperToken Docker Quickstart

Build the image and run the relay or the Blackjack example with Docker Compose.
For how these services fit the deployment modes, see
[deployment modes](docs/architecture/deployment-modes.md).

## Prerequisites

- Docker Engine 20.10 or later
- Docker Compose V2 (comes with Docker Desktop)

## Build the image

```bash
docker build -t hypertoken:latest .
```

The Dockerfile has two stages:

- **Builder** (`node:20-bookworm`): installs the locked dependencies with
  `npm ci` and runs `npm run build`. The build copies the Blackjack server,
  client and token sets into `dist/` alongside the compiled game.
- **Runtime** (`node:20-bookworm-slim`): installs only production dependencies
  from the same lockfile and copies `dist/` from the builder. It runs
  `node dist/cli/index.js relay` by default.

## Run the relay

```bash
docker compose up relay
```

The relay listens on port 3000. `docker compose up` with no profile starts
the relay only. The relay answers `/health` over HTTP. Other HTTP requests
receive `426 Upgrade Required`, so use a WebSocket client for relay traffic.

The relay is intentionally unauthenticated. Read
[relay mode](docs/networking/relay-mode.md) before exposing it beyond a
trusted network.

## Run the example services

The `examples` profile adds a Blackjack server on port 9090 and two terminal
clients. To play, run one command per terminal:

```bash
docker compose up blackjack-server
docker compose run --rm blackjack-alice
docker compose run --rm blackjack-bob
```

The clients wait for the server to listen before connecting to
`ws://blackjack-server:9090`. Once both are seated, each terminal prompts
for a bet. From the host, use `ws://localhost:9090`.

To smoke-test the whole profile instead, start it with both seats free:

```bash
docker compose --profile examples up --wait
docker compose --profile examples logs blackjack-alice blackjack-bob
docker compose --profile examples down
```

Check for `Seated as Alice` and `Seated as Bob` and a bankroll and bet
prompt for each player. The prompts confirm that both clients connected
to the same table.

## Ports

| Port | Service | Profile |
| --- | --- | --- |
| 3000 | `relay` | default |
| 9090 | `blackjack-server` | `examples` |

## Rebuild after code changes

```bash
docker compose build
docker compose build --no-cache
```

## Health check

`docker compose --profile examples ps` shows both server health checks.
Compose probes the relay's HTTP `/health` endpoint and checks that the
Blackjack server accepts TCP connections on port 9090.

## Troubleshooting

**Container exits immediately**: check `docker compose logs relay`, or run
`docker run -it hypertoken:latest` to see the error in the foreground.

**Port already in use**: change the host side of the mapping, for example
`docker run -p 3001:3000 hypertoken:latest`.

**TypeScript build fails**: give Docker enough memory for `npm run build`, then
rebuild.

## Next steps

- Read the main [README.md](./README.md) for HyperToken concepts.
- Read [deployment modes](docs/architecture/deployment-modes.md) before
  deploying a relay or an authoritative service.
- Explore examples in the `examples/` directory.
