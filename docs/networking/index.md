# Networking

HyperToken synchronizes Automerge CRDT documents. The network layer carries
CRDT sync blobs rather than game commands in peer mode; game logic remains in
the Engine and Chronicle.
The sync boundary is a typed `SyncTransport` port: adapters validate the V1
`{ version: 1, kind: "sync", data }` envelope and pass normalized bytes to
the sync manager (`ConsensusCore`); sync is not routed through `net:message`.
Application messages are flat objects delivered by `net:message`; see the
[WebSocket transport](websocket-transport.md).

There are two distinct deployment models:

| Model | State owner | Typical transport |
| --- | --- | --- |
| Relay-assisted peer sync | Every peer keeps a CRDT replica | WebSocket relay, optionally upgraded to WebRTC |
| Authoritative server | A server Engine owns the room state | WebSocket command protocol |

Choose peer sync when replicas should continue local work and merge later.
Choose an authoritative room when one server should serialize dispatches and
project state to clients. Neither model, by itself, is a claim of cheat
prevention; application trust and validation remain product responsibilities.

Generic relay-assisted peer sync is not end-to-end encrypted. The standalone
`E2EEncryption` helper is optional application plumbing, not part of generic
Engine/CRDT synchronization; it currently uses a direct ECDH-derived AES-GCM
session key, and HKDF is unused. [Cuttle multiplayer](../examples/cuttle.md)
instead keeps private information on its authoritative server and sends
per-player views.

Relay-assigned peer IDs are connection-scoped and non-authenticated. They may
change after reconnecting and are not durable identities.

The supplied relay is intentionally unauthenticated. For production use,
protect the deployment with authenticated infrastructure and authenticated
TURN credentials where WebRTC is used. See the topic pages for transport and
failure details.
