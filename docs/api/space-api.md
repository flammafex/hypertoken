# Space API

`Space` manages named CRDT-backed zones and token placements. This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](contracts.md#choose-a-surface).

```ts
new Space(session, name = "space", options?)
Space.fromDocument(session, name = "space")
```

Useful reads are `zones`, `zone(name)`, `zoneCount(name)`, `cards(zoneName?)`,
`findCard(idOrPredicate)`, `toJSON()`, and `snapshot()`.

Mutating methods include `place(zone, token, opts?)`, `move(...)`, `flip(...)`,
`remove(...)`, `clear()`, `createZone(...)`, `deleteZone(...)`, `clearZone(...)`,
`lockZone(...)`, `transferZone(...)`, `fan(...)`, `spreadZone(...)`,
`stackZone(...)`, and `shuffleZone(...)`. The facade also contains zone utility
methods for drawing/pushing and spreads.

When an Engine owns the facade, use `space:*` dispatch actions rather than
calling these writes directly. The [Space actions](../action-reference/space-actions.md)
page maps each action to its method.

Helper methods:

| Method | Result |
| --- | --- |
| `pile(name)` | The placements in a zone, the same as `zone(name)`. |
| `peekZone(name, n = 1)` | The top placement, or `null` for an empty zone. With `n > 1`, up to `n` placements, top first. |
| `drawFromZone(name, n = 1)` | Removes up to `n` top placements and returns them, top first. Returns `[]` for a locked zone or an invalid count. |
| `pushToZone(name, cards)` | Adds one placement or an array of placements. Does nothing for a locked zone. |
| `returnToStack(stack, zoneName, n = 1, { toTop = true })` | Draws up to `n` placements from the zone, inserts their tokens into `stack` at the top (or the bottom when `toTop` is false), and returns the tokens. |
| `collectAllInto(stack, { includeEmpty = false })` | Moves the tokens of the non-empty zones into `stack`, clears those zones, shuffles `stack`, and returns the number of tokens moved. |
| `defineSpread(name, zones)` | Stores a named layout on this facade instance. It is not saved in the document. |
| `dealSpread(name, source, { faceUp = true })` | Places one token from a `Stack` or `Source` in each zone of a defined spread, in order, until the source runs out. |
| `clearSpread(name)` | Empties the zones of a defined spread. Does nothing for an undefined name. |

The helpers that write (`drawFromZone`, `pushToZone`, `returnToStack`,
`collectAllInto`, `dealSpread` and `clearSpread`) change the document directly,
outside `dispatch()`. They skip the action history and observers. Under an
Engine, prefer the `space:*` actions for any write that has one.
