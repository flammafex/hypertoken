# Network API

This page documents network classes and Engine connection operations. Network
transport is not an ActionRegistry category and does not define invented
`network:*` actions.

## Engine integration

`engine.connect(url)` wires a `PeerConnection` to the game document through
the sync manager (`ConsensusCore`); with `useWebRTC: true`, it uses `HybridPeerManager`. The
transport exchanges Automerge sync messages, not game command histories.
Use `engine.disconnect()` before `compact()`, `resume()`, or other operations
that require a detached document.

## Classes

- `PeerConnection(url, engine?, options?)`: WebSocket client with
  `connect()`, `disconnect()`, `sendToPeer()`, `broadcast()`, peer IDs, and
  reconnect buffering.
- `HybridPeerManager(options)`: WebSocket/WebRTC upgrade manager with
  `connect()`, `disconnect()`, `sendToPeer()`, `broadcast()`,
  `upgradeToWebRTC(peerId)`, and peer inspection methods.
- `WebRTCConnection(remotePeerId, config?)`: one encoded DataChannel with
  offer/answer/ICE methods, `send`, `close`, and connection state.
- `MessageCodec(config?)`: JSON or MessagePack encode/decode with optional
  compression. Encryption framing is reserved and currently unimplemented.
- `SyncTransport`: core-owned typed CRDT port. `PeerConnection` and
  `HybridPeerManager` implement its peer-open, peer-close, frame, and accepted
  send operations; sync wire envelopes are V1 and are not `net:message`.
- `UniversalRelayServer(options?)`: WebSocket relay with `start()`, `stop()`,
  peer and signaling routing, optional room multiplexing, health endpoints, and
  rate limiting. It keeps connection, room-membership and rate-limit state in
  memory, but no game state. It is unauthenticated unless an
  [experimental admission provider](#experimental-relay-admission) is configured.
- `AuthoritativeServer(engine, options?)`: server-owned Engine and JSON
  `describe`/`dispatch`/`history` protocol. `RoomAuthoritativeServer` extends
  this model with room Engines.

Import these classes, their configuration types, `ConsensusCore`, and the
sync transport types from `hypertoken-monorepo/network`.

## Authoritative room hooks

`RoomAuthoritativeServer` subclasses can host a `defineGame()` match. See
[Cuttle's room lifecycle](../networking/authoritative-server.md#host-a-defined-game).

| Protected hook | Purpose |
| --- | --- |
| `createRoomEngine(roomCode, variant?)` | Return an Engine or a promise for one. The room becomes available after creation and optional `initializeRoom` finish. |
| `runInRoom(roomCode, operation)` | Queue a membership change or other operation alongside that room's dispatches. Await its result outside the queue. |
| `dispatchRoomAction(room, clientId, type, payload)` | After `beforeDispatch` approves, run a checked action. Defaults to `room.engine.dispatchChecked`. A seat adapter can return `{ ok: true, result? }` or `{ ok: false, error? }`. |
| `bindRoomEngine(room, engine)` | Bind the replacement Engine to the room's broadcasts after a successful rematch. The game host owns cleanup of the previous match. |
| `getStateForRoom(roomCode, clientId)` | Project the state for a particular connection. |

## Experimental relay admission

`UniversalRelayServerOptions.admissionProvider?: RelayAdmissionProvider` is an
experimental, generic extension seam. The provider signature is:

```ts
interface RelayAdmissionContext {
  operation: "connect";
  connectionId: string;
  remoteAddress?: string;
}

interface RelayAdmissionDecision {
  allowed: boolean;
  reason?: string;
}

interface RelayAdmissionProvider {
  authorize(
    credential: unknown,
    context: RelayAdmissionContext,
  ): Promise<RelayAdmissionDecision>;
}
```

`PeerConnectionOptions.getAdmissionCredential?: () => Promise<unknown>` and
`EngineNetworkOptions.getAdmissionCredential` obtain an opaque, fresh
credential for each socket open/reconnect. The client sends one encoded
`{ type: "admission", credential }` frame while admission is pending. A
configured provider must allow it before `welcome`, peer rosters, room
operations, routing, or WebRTC signaling; provider failures and timeouts fail
closed. The reserved frame is never relayed, even without a provider. Without
an admission provider, the relay remains exactly open legacy behavior; without
a client callback, no admission frame is sent.

This seam does not provide game-rule validation, player/human identity,
peer-key or ECDH binding, secure transport or encrypted sync, room
authorization, replay protection or key rotation, or fair play. TLS/WSS is a
separate deployment concern. No external credential service or SDK integration
is implied.
