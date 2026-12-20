# Source actions

A `Source` is a draw pool that combines several stacks, such as a casino shoe.
These actions need a source attached to the Engine. Without one, each throws
`No source attached to engine`. Counts must be positive integers no larger than
the tokens that remain.

| Type | Payload | Result / effect |
|---|---|---|
| `source:draw` | `{ count? }` | Removes the top `count` tokens (default 1). With a count of 1, returns that token. Otherwise returns an array, top first. |
| `source:shuffle` | `{ seed? }` | Reshuffles the source's ranks. A `seed` replaces the stored seed first. |
| `source:burn` | `{ count? }` | Removes the top `count` tokens (default 1) into the source's burned list and returns them as an array. |
| `source:addStack` | `{ stack }` | Adds the tokens of a `Stack` instance to the source and stores them as that stack's reset template. Pass a `Stack` instance, not a plain array. Throws without `stack`. |
| `source:removeStack` | `{ stackId }` or `{ stack }` | Removes the entries that belong to one stack. `stackId` takes precedence when present. A `stack` must be a `Stack` instance that this source facade added. Throws if neither is given, or if the ID isn't bound to the source. |
| `source:reset` | none | Restores each stack's reset template and clears the burned list. |
| `source:inspect` | none | Returns the source state: `stacks`, `stackIds`, `tokens`, `burned`, `seed`, `reshufflePolicy`, `tokenRanks` and `resetTemplates`. |

`source:draw` and `source:burn` throw when the count is not a positive integer
or exceeds the remaining tokens. The same operations emit events with matching
names, such as `source:draw` and `source:burn`, when they succeed. Those are
event names, not actions.
