# Stack API

`Stack` is a CRDT-backed ordered collection of tokens over a game document (`Chronicle`). This is part of the advanced Engine API (`hypertoken-monorepo/engine`). Games written with `defineGame()` don't need it; see [what is stable](contracts.md#choose-a-surface).

```ts
new Stack(session, tokens?, options?)
Stack.fromDocument(session)
```

`options` supports `seed?` and `autoInit?`. The facade exposes `size`, `tokens`,
`drawn`, `discards`, and `canReset` getters, plus `toJSON()`.

Mutating methods include `draw(n?)`, `drawMany(n)`, `shuffle(seed?)`, `reset()`,
`burn(n?)`, `discard(token)`, `cut(position?, options?)`, `insertAt(token,
index)`, `removeAt(index)`, `swap(i, j)`, and `reverseRange(i, j)`. `draw()` with
no count returns one token or `undefined`; `draw(n)` and `drawMany(n)` return an
array. They write through the shared game document and emit domain events.

For application code using an Engine, prefer the corresponding `stack:*`
dispatch actions so history, post-commit observers, and Engine events remain
consistent.
