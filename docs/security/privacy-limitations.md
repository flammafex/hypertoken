# Privacy limitations

Hidden UI is not hidden state. If plaintext hands, future draws, or private
metadata enter a shared Chronicle, peers that receive the document may inspect
them. Server projection can reduce disclosure in an authoritative room, but
raw P2P CRDT sync is not protected by that projection.

Projection is view-only. It does not authenticate peer-authored state or make a
CRDT update trustworthy. `UniversalRelayServer` is an opaque relay, not a
projection boundary. Saves are not encrypted at rest; see
[import and export](../persistence/import-export.md).

For a [defined game](../examples/custom-game.md#player-sessions), bind each
connection to its authenticated seat on the host. Send that player's menu
and outcome. Keep the match, seed, records, saves and simulation reports on
the host. A menu label or the order of choices can leak information, too:
[compare the entire observation on two branches](../testing-games.md#check-privacy-and-rejection)
where only an opponent's hidden choice differs.

The generic E2E implementation in `network/E2EEncryption.ts` is security
critical but currently unwired from the general sync/peer path; the
`MessageCodec` encrypted flag is reserved and throws when used. Do not document
generic HyperToken multiplayer as encrypted by default.

[Cuttle multiplayer](../examples/cuttle.md) trusts an authoritative server to
keep deck order and private hands out of other players' views. Seats are bound
to live connections and spectators receive a public view. This is a trust
boundary, not a proof that the server behaved fairly or a substitute for TLS.
Moves can still reveal information that the rules make visible.
