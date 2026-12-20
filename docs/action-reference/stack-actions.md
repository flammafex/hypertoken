# Stack actions

These actions operate on the Engine's attached `Stack`. A stack action fails if
no stack is attached. Optional shuffle seeds use the shared seeded random
implementation, which is useful for reproducible tests and replays.

| Type | Payload | Result / effect |
|---|---|---|
| `stack:draw` | `{ count? }` | Array of up to `count` tokens, top first. Defaults to one; an empty deck returns `[]`. |
| `stack:peek` | `{ count? }` | Copies of up to `count` top tokens, top first. Doesn't remove them; an empty stack returns `[]`. |
| `stack:shuffle` | `{ seed? }` | Reorders stack ranks |
| `stack:burn` | `{ count? }` | Moves up to `count` top tokens to discards and returns them |
| `stack:reset` | none | Restores the document's reset template |
| `stack:cut` | `{ position? }` | Rotates logical order |
| `stack:insertAt` | `{ position?, card }` | Inserts `card` at `position`, from 0 through the current size. Throws without `card` or outside that range. |
| `stack:removeAt` | `{ position? }` | Removes and returns the token at `position`. Throws outside the stack. |
| `stack:swap` | `{ i, j }` | Swaps two positions. Throws if either index is out of range. |
| `stack:reverse` | none | Reverses the full stack. Throws on an empty stack. |
| `stack:discard` | `{ card }` | Adds a token to discards and returns it |

All state-changing operations are Chronicle transactions. Concurrent ordering
is represented by CRDT rank sidecars; the action is not a replacement of the
whole membership list.
