# HyperToken Networking

This document defines the application-message contract for the implemented
peer-to-peer transports.

## Application messages

An application message is a non-null object record. The transport does not
impose a schema: application fields may be arbitrary and untyped.

Consumers receive both transports through the same event:

```ts
network.on("net:message", (event: IEvent) => {
  const message = event.payload;
});
```

`net:message` is an `IEvent`. Its `payload` is the flat application object,
not another event or a transport envelope. The transport adds or overwrites
`fromPeerId` with the peer ID associated with the receiving transport.

## Transport wire forms

- **WebSocket relay:** The sender puts the application object in
  `{ type: "p2p", targetPeerId, payload }`. The relay routes this wrapper and
  supplies `fromPeerId` from the sending WebSocket connection. The receiver
  removes the wrapper before emitting `net:message`.
- **WebRTC:** The DataChannel carries the encoded application object directly;
  it does not use the WebSocket `p2p` wrapper. The connection manager supplies
  `fromPeerId` from the peer ID captured for that DataChannel and emits the
  same flat application payload.

The default WebRTC DataChannel is reliable and ordered (`ordered: true`, with
no `maxRetransmits` limit). This is the default for WebRTC control and
application traffic; callers may override the WebRTC configuration.

## Trust and validation

Applications must never trust a `fromPeerId` value supplied in an application
object. It is transport metadata and is authoritative only when assigned by
the local transport layer.

`ConsensusCore` owns sync-message validation. It accepts only the expected
sync shape, requires sync data and the transport-provided `fromPeerId`, and
passes accepted messages to the Chronicle sync protocol. Application handlers
must not use an application-supplied sender field as a substitute for this
identity.

Relay-assigned peer IDs are connection-scoped relay identifiers. They are not
durable authenticated or TOFU identities and may change when a connection is
re-established. A durable identity must be established separately. During key
exchange, the claimed `peerId` must be bound to—and match—the authoritative
transport peer ID; a claimed ID alone is insufficient.

The Cuttle encrypted-session refresh uses the same flat application-message
contract for its readiness control frame: `{ type: "cuttle:state-ready" }`.
The frame carries no game state or plaintext hand data. A client accepts it
only when the transport-provided `fromPeerId` equals its current host peer;
the client then loads the refreshed CRDT snapshot before enabling gameplay.
