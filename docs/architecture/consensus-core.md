# Consensus Core

`core/ConsensusCore.ts` adapts Chronicle's Automerge sync protocol to the
core-owned typed `SyncTransport` port. It tracks one sync state per opaque,
transport-created peer reference and accepts only non-empty `Uint8Array`
frames. Wire envelopes, JSON/base64, MessagePack, and sender IDs are outside
the core boundary.

Inbound frames are validated for size, rate, and Automerge encoding before
`session.receiveSyncMessage()` is called. Peer-open and peer-close explicitly
create and remove sync state. Outbound state advances only when
`sendSync()` accepts the frame; backpressure is represented by one coalesced
pending bit rather than an unbounded queue.

ConsensusCore does not interpret game actions or choose winners for domain conflicts. It provides transport-independent document synchronization. Authentication, room policy, relay behavior, and connection selection belong to the network layer.
