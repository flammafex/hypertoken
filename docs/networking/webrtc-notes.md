# WebRTC notes

`WebRTCConnection` wraps a DataChannel. The default channel is reliable and
ordered. `SignalingService` exchanges offers, answers, and ICE candidates over
the existing WebSocket path; the relay does not carry the game state once a
DataChannel is active.

A DataChannel carries the encoded application object directly. It does not use
the WebSocket `p2p` wrapper. The hybrid manager sets `fromPeerId` from the peer
ID captured for that channel and emits the same flat `net:message` shape as
the WebSocket path. The default is reliable and ordered (`ordered: true`, no
`maxRetransmits` limit). Callers can override both in the WebRTC config.

Connection setup uses the configured STUN/TURN servers. On failure the hybrid
manager retries once with TURN and then falls back to the WebSocket relay.
TURN is a connectivity aid, not authentication. A production deployment
should use authenticated, short-lived TURN credentials and TLS/WSS for
signaling. The repository does not make authenticated TURN a default service
or provide a complete production identity system.
