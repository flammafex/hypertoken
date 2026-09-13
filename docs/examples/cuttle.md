# Cuttle

Cuttle is a strategic card-combat example: players race to 21 points while
playing point cards, permanents, one-offs, counters, and scuttles. The canonical
rules live in the framework-agnostic `examples/cuttle/CuttleGame.ts`, whose
state is a plain mutable object and whose public interface includes
`getValidActions(player)` and `getObservation(player)`.

## Run it

```bash
npm run cuttle
node --loader ./test/ts-esm-loader.js examples/cuttle/cli.js --variant standard
node --loader ./test/ts-esm-loader.js examples/cuttle/cli.js --variant cutthroat

npm run cuttle:server       # authoritative room server
npm run cuttle:client       # client (use another terminal)
```

For the browser UI, open `examples/cuttle/web/index.html` with a static server;
it uses the authoritative browser/server path. The local CLI and authoritative
server/client modes are unaffected.

The former private two-way CRDT mode is unavailable. Its npm scripts were
removed, and direct execution of `examples/cuttle/crdt-client.ts` fails closed
before Engine, relay, or E2E setup. `CRDT_SYNC_SCOPE.md` and the retained CRDT
helpers document the disabled design for source-level review only.

## Supported integration modes

The local CLI calls `CuttleGame.action(player, command)` after checking the
valid-action list. The authoritative server binds `cuttle:*` actions to a
`RoomAuthoritativeServer`, projects per-player state, and serializes room
dispatches. The browser client uses that authoritative path. These supported
modes share rules but are not identical state backends.

## Variants and tests

Classic is the two-player default. Standard changes several card effects;
cutthroat adds three-player rules and Jokers. Relevant checks for the retained
CRDT helpers and Cuttle rules are:

```bash
npm run test:cuttle:sync
npm run test:cuttle:crypto
npm run test:cuttle:hardening
```
