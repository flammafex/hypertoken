# Experimental modeling helpers

Import from `hypertoken-monorepo/model`. These helpers build and update plain
JSON values for [`defineGame()`](game-api.md), with no Engine or document
dependencies. They work the same way on the document and memory backends.
The API is experimental and may change.

## Tokens and collections

| Function | Result |
| --- | --- |
| `token(id, data?)` | A frozen `{ id, data }`, with an empty object for omitted data. The supplied ID is used verbatim. |
| `ordered(items)` | A frozen copy of an ordered collection of items with distinct IDs. |
| `draw(items, count = 1)` | `{ drawn, rest }`. Draws exactly `count` from the front, in order. Zero is valid; a negative, fractional or excessive count throws. |
| `zones({ hand, stock, ... })` | A frozen copy of the named collections. An ID may appear in only one zone. |
| `transfer(zones, from, to, id)` | A new zone map. Removes the item with that ID from `from` and appends it to `to`, preserving all other item order. Missing zones, the same source and destination, and IDs no longer in the source throw. |
| `drawPool([pileA, pileB, ...], random?)` | One ordered collection, with distinct IDs across all piles. Without `random`, the result follows pile and item order. To shuffle, pass the callback's `GameRandom`; do not retain it. |

An item needs its own nonblank string `id`. IDs must be well-formed Unicode
and are compared exactly, not by label or normalized text. Helpers copy
and freeze nested data without modifying the input. They reject values
that cannot be stored in a [game position](../examples/custom-game.md#game-data),
such as class instances, functions, accessors, cycles and sparse arrays.
Uniqueness is checked within the supplied inputs; the game owns identity
across moves and across otherwise unrelated collections.

`parseTokenSetObject(input)` and `loadTokenSetJSON(url, fetchImpl?)` are
also available from this import, along with `TokenSetInput` and
`ParsedTokenSet`. Their `.tokens` can go straight into these helpers.
Loading from a URL performs I/O; do it before running a definition and
pass the loaded data to setup as options if it is not fixed by the game.

## Deal and play by ID

The cards in this example all have the same label. Setup shuffles and deals
two; a move plays the selected ID and refills from the front of the stock.
Checking the ID against the current hand turns a stale selection into an
illegal move rather than a failed apply.

```ts
// ore-deal.ts
import { defineGame } from "hypertoken-monorepo";
import {
  draw, drawPool, ordered, parseTokenSetObject, transfer, zones,
  type ParsedTokenSet, type Zones,
} from "hypertoken-monorepo/model";

const ore = parseTokenSetObject({
  kind: "ore",
  tokens: ["ore:1", "ore:2", "ore:3"].map(id => ({ id, label: "Ore" })),
});

type Card = ParsedTokenSet["tokens"][number];
type State = { areas: Zones<Card, "stock" | "hand" | "played"> };
type Moves = { play: { id: string } };

const game = defineGame<State, Moves>({
  id: "ore-deal",
  setup(_, { random }) {
    const { drawn, rest } = draw(drawPool([ore.tokens], random), 2);
    return { areas: zones({ stock: rest, hand: drawn, played: [] }) };
  },
  moves: {
    play: {
      validate: ({ state }, { id }) => state.areas.hand.some(card => card.id === id),
      apply({ state }, { id }) {
        const { hand, stock, played } = transfer(state.areas, "hand", "played", id);
        const { drawn, rest } = draw(stock, stock.length === 0 ? 0 : 1);
        return { areas: zones({ hand: ordered([...hand, ...drawn]), stock: rest, played }) };
      },
    },
  },
});

const match = await game.create(undefined, { seed: 42, record: true, backend: "memory" });
const id = match.state.areas.hand[0].id;
await match.play("miner", { type: "play", payload: { id } });
const record = match.exportRecord();
await match.close();
const replay = await game.replay(record);
await replay.close();
```

## Derive new tokens

Use `compose(parents, output)` or `split(parent, outputs)` when a move
replaces tokens. Supply the new IDs explicitly in the output tokens:

```ts
// derive-tokens.ts
import { compose, split, token } from "hypertoken-monorepo/model";

const first = token("ore:1", { label: "Ore" });
const second = token("ore:2", { label: "Ore" });
const bar = compose([first, second], token("bar:1", { weight: 2 }));
// bar._mergedFrom is ["ore:1", "ore:2"].

const pieces = split(bar, [
  token("chip:1", { weight: 1 }),
  token("chip:2", { weight: 1 }),
]);
// Each piece has _splitFrom: "bar:1".
```

Compose requires at least one parent with no repeated IDs; split requires
at least one output with no repeated IDs. Neither can reuse an immediate
parent ID. Provenance records only immediate parents, not their ancestors
or a complete event history. The helpers do not remove source tokens:
the move must replace them in the returned position and choose IDs that
do not collide with anything else in the game.
