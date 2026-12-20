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

- **Builder** (`node:20-bookworm`): runs `npm install` and `npx tsc`.
- **Runtime** (`node:20-bookworm-slim`): copies the builder's `node_modules`,
  including development dependencies, plus `dist/` and `examples/`. It runs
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
clients:

```bash
docker compose --profile examples up

# Or start the services one at a time, in separate shells
docker compose up blackjack-server
docker compose run blackjack-alice
docker compose run blackjack-bob
```

Inside the Compose network, the clients reach the server at
`ws://blackjack-server:9090`. From the host, use `ws://localhost:9090`.

## Ports

| Port | Service | Profile |
| --- | --- | --- |
| 3000 | `relay` | default |
| 9090 | `blackjack-server` | `examples` |

The Dockerfile `EXPOSE`s port 3000 only.

## Rebuild after code changes

```bash
docker compose build
docker compose build --no-cache
```

## Health check

Probe the relay's `/health` endpoint, not its root path, which returns 426.
Node is available in the runtime image, so no extra tool is needed. Add this
to a Compose file you control:

```yaml
services:
  relay:
    healthcheck:
      test: ["CMD", "node", "-e", "require('http').get('http://localhost:3000/health', (r) => process.exit(r.statusCode === 200 ? 0 : 1))"]
      interval: 30s
      timeout: 10s
      retries: 3
      start_period: 40s
```

## Troubleshooting

**Container exits immediately**: check `docker compose logs relay`, or run
`docker run -it hypertoken:latest` to see the error in the foreground.

**Port already in use**: change the host side of the mapping, for example
`docker run -p 3001:3000 hypertoken:latest`.

**TypeScript build fails**: give Docker enough memory for `npx tsc`, then
rebuild.

## Next steps

- Read the main [README.md](./README.md) for HyperToken concepts.
- Read [deployment modes](docs/architecture/deployment-modes.md) before
  deploying a relay or an authoritative service.
- Explore examples in the `examples/` directory.
