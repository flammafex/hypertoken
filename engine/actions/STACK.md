# Stack Actions

These actions operate on the Engine's attached `Stack`. The bottom card
is at index `0`, the top at `stack.size - 1`. Await each dispatch before
reading the result. Events listed below are emitted by the Stack.

[← Back to Action Reference](../ACTIONS.md)

---

## Actions (11)

1. [stack:shuffle](#stackshuffle) - Randomize stack order
2. [stack:draw](#stackdraw) - Draw cards from top
3. [stack:reset](#stackreset) - Reset to original state
4. [stack:burn](#stackburn) - Discard cards without drawing
5. [stack:peek](#stackpeek) - Look at top cards
6. [stack:cut](#stackcut) - Cut the stack
7. [stack:insertAt](#stackinsertat) - Insert card at position
8. [stack:removeAt](#stackremoveat) - Remove card at position
9. [stack:swap](#stackswap) - Swap two cards
10. [stack:reverse](#stackreverse) - Reverse stack order
11. [stack:discard](#stackdiscard) - Add a card to the discards

---

## `stack:shuffle`

Randomize the order of cards in the stack.

```javascript
// Random shuffle
await engine.dispatch("stack:shuffle");

// Deterministic shuffle with seed
await engine.dispatch("stack:shuffle", { seed: 42 });
```

**Parameters:**
- `seed` (number, optional): Seed for deterministic shuffle

**Returns:** void

**Events:** `shuffle`

**Use cases:** 
- Start of game
- After collecting discards
- Reproducible simulations (with seed)

**Example:**
```javascript
const engine = new Engine({ stack: myStack });

// The same starting order and seed give the same shuffle.
await engine.dispatch("stack:shuffle", { seed: 12345 });
```

---

## `stack:draw`

Draw one or more cards from the top of the stack.

```javascript
// Draw 1 card
const [card] = await engine.dispatch("stack:draw");

// Draw 5 cards
const cards = await engine.dispatch("stack:draw", { count: 5 });
```

**Parameters:**
- `count` (number, default: 1): Number of cards to draw

**Returns:** An array of up to `count` cards, top first. The array is empty
if the stack is empty. Direct `stack.draw()` without a count, in contrast,
returns one card or `undefined`.

**Events:** `draw` on the Stack when cards are drawn; `engine:action` on a successful dispatch.

**Use cases:**
- Agent draws cards
- Dealing hands
- Revealing cards

**Example:**
```javascript
// Deal starting hands
const aliceHand = await engine.dispatch("stack:draw", { count: 7 });
const bobHand = await engine.dispatch("stack:draw", { count: 7 });
```

---

## `stack:reset`

Reset stack to original unshuffled state.

```javascript
await engine.dispatch("stack:reset");
```

**Parameters:** none

**Returns:** void

**Events:** `reset`

**Use cases:**
- Starting a new game
- Practice mode
- Testing specific card orders

**Example:**
```javascript
// Play a round
await engine.dispatch("stack:shuffle");
await playGame();

// Reset for next game
await engine.dispatch("stack:reset");
```

---

## `stack:burn`

Discard N cards from top of stack without drawing them.

```javascript
// Burn 1 card
await engine.dispatch("stack:burn");

// Burn 3 cards
await engine.dispatch("stack:burn", { count: 3 });
```

**Parameters:**
- `count` (number, default: 1): Number of cards to burn

**Returns:** Array of burned cards.

**Events:** `burn` when cards are burned

**Use cases:**
- Poker (burn before flop/turn/river)
- Casino procedures
- Discarding unknown cards
- Anti-cheating measures

**Example:**
```javascript
// Texas Hold'em
await engine.dispatch("stack:burn");  // Burn before flop
const flop = await engine.dispatch("stack:draw", { count: 3 });
```

---

## `stack:peek`

Look at top N cards without removing them.

```javascript
// Peek at top card
const [topCard] = await engine.dispatch("stack:peek");

// Peek at top 3 cards
const top3 = await engine.dispatch("stack:peek", { count: 3 });
```

**Parameters:**
- `count` (number, default: 1): Number of cards to peek at

**Returns:** Array of cards (stack unchanged)

**Events:** No Stack mutation event.

**Use cases:**
- Scrying abilities
- AI planning
- Looking ahead
- Card counting

**Example:**
```javascript
// Host inspection; players get only the views allowed by the game.
const [nextCard] = await engine.dispatch("stack:peek");
if (nextCard) console.log(nextCard.id);
```

---

## `stack:cut`

Cut the stack at a position.

```javascript
// Cut at middle
await engine.dispatch("stack:cut", { position: Math.floor(engine.stack.size / 2) });

// Cut at specific position
await engine.dispatch("stack:cut", { position: 26 });
```

**Parameters:**
- `position` (number, optional): Number of bottom cards to move to the top,
  from `0` to the stack size. Defaults to `0` (no change).

**Returns:** void

**Events:** `stack:cut`

**Use cases:**
- Traditional stack cutting
- Shuffling variations
- Casino procedures

**Example:**
```javascript
// Traditional shuffle + cut
await engine.dispatch("stack:shuffle");
await engine.dispatch("stack:cut", { position: 1 });
```

---

## `stack:insertAt`

Insert a card at a specific position in the stack.

```javascript
await engine.dispatch("stack:insertAt", {
  card: myCard,
  position: 5
});
```

**Parameters:**
- `card` (Token, required): Card to insert
- `position` (number, default: 0): Insertion index (`0` = bottom, `stack.size` = top)

**Returns:** void

**Events:** `stack:insert`

**Use cases:**
- Putting cards back
- Magical effects ("place on top of stack")
- Stack manipulation
- Tutoring effects

**Example:**
```javascript
// Return a drawn card to the top.
const [card] = await engine.dispatch("stack:draw");
if (card) await engine.dispatch("stack:insertAt", { card, position: engine.stack.size });
```

---

## `stack:removeAt`

Remove and return card at specific position.

```javascript
const card = await engine.dispatch("stack:removeAt", { position: 10 });
```

**Parameters:**
- `position` (number, default: 0): Index to remove from

**Returns:** The removed card

**Events:** `stack:remove`

**Use cases:**
- Removing specific cards
- Stack manipulation
- Extracting cards by position

**Example:**
```javascript
// Remove bottom card
const bottomCard = await engine.dispatch("stack:removeAt", { position: 0 });
```

---

## `stack:swap`

Swap two cards in the stack by position.

```javascript
await engine.dispatch("stack:swap", { i: 0, j: 10 });
```

**Parameters:**
- `i` (number, required): First card position
- `j` (number, required): Second card position

**Returns:** void

**Events:** `stack:swap`

**Use cases:**
- Stack manipulation
- Magical effects
- Reordering specific cards

**Example:**
```javascript
// Swap top and bottom cards
const last = engine.stack.size - 1;
if (last > 0) await engine.dispatch("stack:swap", { i: 0, j: last });
```

---

## `stack:reverse`

Reverse the entire stack order.

```javascript
await engine.dispatch("stack:reverse");
```

**Parameters:** none

**Returns:** void

**Events:** `stack:reverseRange`

**Use cases:**
- Stack manipulation
- Special abilities
- Chaos effects

**Example:**
```javascript
// Flip stack upside down
await engine.dispatch("stack:reverse");
```

---

## `stack:discard`

Add a card to the discards. This action doesn't remove it from another
container. It returns the submitted card and emits `discard`.

```javascript
const [card] = await engine.dispatch("stack:draw");
if (card) await engine.dispatch("stack:discard", { card });
```

---

## Common Patterns

### Standard Game Setup
```javascript
import { Chronicle, Engine, Stack } from "hypertoken-monorepo/engine";

const stack = new Stack(new Chronicle(), [{ id: "ace-spades" }, { id: "two-spades" }]);
const engine = new Engine({ stack });

await engine.dispatch("stack:shuffle", { seed: 42 });
```

### Deterministic Shuffle (for testing)
```javascript
// Restore the original order before repeating the shuffle.
await engine.dispatch("stack:reset");
await engine.dispatch("stack:shuffle", { seed: 42 });
```

### Card Counting / Peeking
```javascript
// Count high cards remaining
const next5 = await engine.dispatch("stack:peek", { count: 5 });
const highCards = next5.filter(c => c.meta?.value >= 10).length;

console.log(`${highCards} high cards in next 5`);
```

### Manipulate Stack Order
```javascript
// Put specific card on top
const position = engine.stack.tokens.findIndex(card => card.id === "ace-spades");
if (position >= 0) {
  const card = await engine.dispatch("stack:removeAt", { position });
  await engine.dispatch("stack:insertAt", { card, position: engine.stack.size });
}
```

---

[← Back to Action Reference](../ACTIONS.md)
