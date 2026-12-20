# Batch actions

These `tokens:*` actions operate on arrays of token values that the caller
passes in. They don't call `session.change()`, so they never write the
document. Predicates and operations are named strings, not functions.

The `reversed`, `merged` and `split` predicates read the [token](../api/token-api.md)
flags `_rev`, `_merged` and `_split`. Missing flags count as false. `normal`
matches tokens with no reversal. Batch operations change flags on copies;
they don't combine tokens or change [provenance](../concepts/provenance.md).

| Type | Payload | Result / effect |
|---|---|---|
| `tokens:shuffle` | `{ decks, seed? }` | Returns a shuffled copy of each deck. With `seed`, each deck gets a seed derived from `seed` and its index, so the result repeats. Without `seed`, it uses `Math.random`. Throws unless `decks` is an array. |
| `tokens:draw` | `{ decks, counts }` | Returns `{ drawn, decks }`. For each deck, takes up to `counts[i]` tokens from the top (the end of the array). `drawn` lists them top first, and `decks` holds the remainder. Throws unless both arrays are given and their lengths match. |
| `tokens:filter` | `{ tokens, predicate? }` | Returns the tokens that match a flag predicate. Defaults to `reversed`. Accepts only `reversed`, `normal`, `merged` and `split`; other predicates throw. |
| `tokens:map` | `{ tokens, operation? }` | Returns a new array with `operation` applied to each token. Defaults to `flip`. `flip` toggles `_rev`, `merge` sets `_merged: true`, and `unmerge` sets `_merged: false`. Throws for any other operation. |
| `tokens:find` | `{ tokens, predicate? }` | Returns the first token that matches, or `null`. Accepts the four flag predicates plus `kind:<value>` and `group:<value>`. An unknown predicate returns `null`. |
| `tokens:count` | `{ tokens, predicate? }` | Returns how many tokens match. Accepts the same predicates as `tokens:find`. An unknown predicate returns `0`. |
| `tokens:forEach` | `{ tokens, operation? }` | Same as `tokens:map`. Returns the mapped array, not `undefined`. |
| `tokens:collect` | `{ sources }` | Returns one array of the tokens from each named source, in the order given. Sources are `stack`, `discard` (or `discards`), `drawn`, `source`, or a `Space` zone name, where each placement contributes its token snapshot. Tokens aren't deduplicated. Throws unless `sources` is an array. |

For example, to count the reversed tokens in a hand copy:

```js
const reversed = await engine.dispatch("tokens:count", {
  tokens: hand,
  predicate: "reversed",
});
```

A batch result is a plain value. Nothing is written to the document unless
your code writes it, for example with a [game action](game-actions.md) or a
match move.
