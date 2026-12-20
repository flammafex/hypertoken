# Deployment Modes

HyperToken can run as a local Node process, a browser client, a relay-assisted peer network, or an application with a server-side authority. Use the default document backend for persistence and networking. Local simulations and training can also use [memory matches](../api/game-api.md#choose-a-backend).

| Mode | Use | Boundary |
| --- | --- | --- |
| Local CLI | Develop or play an example without a network. | State is in one process unless persisted. |
| Browser client | Run a bundled game in the browser. | Browser shims and hosting must support the generated bundle. |
| Relay-assisted peers | Connect clients through `npm run relay` or Compose. | The relay forwards traffic and is unauthenticated. |
| Authoritative service | Use the server classes in `network/` when an application needs a trusted room/server process. | Authority and validation are application deployment choices. |

## Run the relay or Blackjack demo

`npm run relay` starts the WebSocket relay on port 3000. With Docker Engine 20.10+ and Compose V2, you can also run the services in `docker-compose.yml`:

```bash
docker build -t hypertoken:latest .
docker compose up relay
```

The [Blackjack demo](../examples/blackjack.md#what-a-seat-can-see) on port
9090 keeps the match on the server and sends each client its own menu.
Run `docker compose up blackjack-server` first, then
`docker compose run --rm blackjack-alice` and `docker compose run --rm blackjack-bob`
in separate shells. Both clients wait for the server to accept connections.

For [Cuttle rooms](../examples/cuttle.md#run-it), start `npm run cuttle:server`
on port 8080. Terminal clients connect directly. The browser uses `/ws`
on the origin serving the game. The room server keeps the full match and
projects a separate view for each player or spectator.

Authentication, TLS termination, persistence policy, resource limits, and monitoring must be supplied by the deployment environment.
