# Authoritative server

`AuthoritativeServer` owns an Engine and Chronicle on the server. Clients use
the JSON command protocol (`welcome`, `state`, `describe`, `dispatch`,
`history`, `dispatch:result`, and `error`) rather than directly exchanging
CRDT sync messages with one another. `RoomAuthoritativeServer` creates one
Engine per room, validates membership, and serializes dispatches through a
per-room queue.

The server's outbound projection boundary allows subclasses to define what a
principal receives. Unknown outbound categories are dropped, error strings and
room codes are sanitized, and history is denied by default because actions can
contain private payloads. These are trust-boundary mechanisms, not a general
claim that the product prevents cheating; game-specific validation still needs
to be implemented and reviewed.

Use this model when a central Engine should be the state owner and clients
should receive server-projected state. It is a different topology from the
relay-assisted CRDT mesh, not an alternate relay configuration.

## Host a defined game

In [Cuttle](../examples/cuttle.md#authoritative-rooms) each room holds one
match. `CuttleRoomServer.ts` supplies an asynchronous `createRoomEngine`
that deals the game and returns `match.engine`. The room stays out of the
public list during setup. If creation fails, the server releases the room
reservation.

1. Bind a session and adapter to the joining connection. Keep seats and
   ready votes in `CuttleTable.ts`, separate from the game position.
2. Use `getStateForRoom` to send a seat's view, menu and public log.
   Spectators get a separate public projection. The record, random seed
   and complete turn schedule stay on the server.
3. Queue membership changes with `runInRoom`. A dispatch already runs in
   that queue: check its connection and menu in `beforeDispatch`, then
   submit the choice through the seat adapter in `dispatchRoomAction`.
   A failed move adds no public history entry.
4. For a rematch, create the new match and seat bindings before replacing
   the old ones. Call `bindRoomEngine` and close the previous match. If the
   deal fails, players can retry the last vote.

See the [network API](../api/network-api.md#authoritative-room-hooks)
for the subclass hooks.

## Outbound projection

Every built-in server send passes through
`projectOutbound(principal, category, payload)`. The principal holds
`clientId` and, where known, `roomCode` and `playerIndex`. Returning `null` or
`undefined`, throwing, or failing serialization denies the send. A custom
message shape is denied unless an override projects it.

`projectHistory(principal, entry, index)` projects each history entry on its
own. Its default returns `null`, so history responses carry no actions. A
failure on one entry omits only that entry.

The defaults disclose little. The base server reports history length. Room
views report the room code and history length. Dispatch acknowledgements and
errors omit the submitted payload and the handler result. Error text is
sanitized.

Keep `getStateForClient(clientId)` and `getStateForRoom(roomCode, clientId)` to
build each player's state. Override `projectOutbound` for the final envelope
and disclosure rule. Override `projectHistory` only for fields that are safe to
reveal. Send with `sendToClient()` rather than writing to a WebSocket directly.

## Reconnects

A reconnect creates a new connection identity and gets a freshly computed,
projected welcome view. There is no durable reconnect or catch-up protocol.
