/*
 * Copyright 2025 The Carpocratian Church of Commonality and Equality, Inc.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *      http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

/*
 * core/Stack.ts
 */
import { Emitter } from "./events.js";
import { shuffleArray } from "./random.js";
import { IStackState, IToken, ReversalPolicy } from "./types.js";
import { Chronicle } from "./Chronicle.js";
import { sanitizeToken, sanitizeNominalToken, clone } from "./serialize.js";
import {
  findEntryIndex,
  generateEntryId,
  orderedEntries,
  orderedEntriesUnion,
  rankForIndex,
  assertStackOrdering,
  ORDERING_VERSION,
  canonicalContentFingerprint,
} from "./order.js";

export interface StackOptions {
  seed?: number | null;
  autoInit?: boolean;
}

function stackMembers(state: IStackState): IToken[] {
  return orderedEntriesUnion(state.stack, state.resetEntries, state.stackRanks);
}

/** Remove one logical Stack member from whichever CRDT membership store owns it. */
function removeStackMember(doc: any, entryId: string): IToken | undefined {
  const listIndex = findEntryIndex(doc.stack.stack, entryId);
  if (listIndex >= 0) {
    const [entry] = doc.stack.stack.splice(listIndex, 1);
    delete doc.stack.stackRanks![entryId];
    return entry ? clone(entry) : undefined;
  }
  const keyed = doc.stack.resetEntries;
  if (keyed && keyed[entryId]) {
    const entry = clone(keyed[entryId]);
    delete keyed[entryId];
    delete doc.stack.stackRanks![entryId];
    return entry;
  }
  return undefined;
}

/**
 * Stack: CRDT-backed ordered collection of tokens
 * Provides atomic operations for card games (draw, shuffle, burn, etc.)
 */
export class Stack extends Emitter {
  public readonly session: Chronicle;
  private _seed: number | null;
  private _rev: ReversalPolicy;
  private _original: IToken[];

  /**
   * Create a new Stack
   * @param session - Chronicle instance for CRDT state management
   * @param tokens - Initial tokens in the stack
   * @param options - Configuration options
   * @throws Error if session is null/undefined
   */
  constructor(session: Chronicle, tokens: readonly IToken[] = [], { seed, autoInit = true }: StackOptions = {}) {
    super();

    if (!session) {
      throw new Error("Stack requires a valid Chronicle session");
    }

    this.session = session;
    this._original = tokens.map(t => {
      const entry = sanitizeToken(t);
      entry._entryId = generateEntryId("stack");
      return entry;
    });
    this._seed = seed ?? null;
    this._rev = { enabled: false, chance: 0.18, jitter: 0.04 };

    // Only initialize CRDT state if autoInit is true (Default)
    // Clients should set this to false to avoid overwriting Host state
    if (autoInit && !this.session.state.stack) {
      this.session.change("initialize stack", (doc) => {
        const cleanStack = this._original.map(t => sanitizeToken(t));
        doc.stack = {
          stack: cleanStack,
          drawn: [],
          discards: [],
          orderingVersion: ORDERING_VERSION,
          stackRanks: Object.fromEntries(cleanStack.map((token, index) => [token._entryId!, index])),
          resetTemplate: tokens.map(token => sanitizeNominalToken(token)),
        };
      });
    }
  }

  // Read directly from CRDT
  private _orderingState(): IStackState | undefined {
    const state = this.session.state.stack;
    if (state) assertStackOrdering(state);
    return state;
  }

  /** Return a validated copy of the document-owned nominal reset template. */
  private _resetTemplate(state: IStackState): IToken[] | null {
    if (!Array.isArray(state.resetTemplate)) return null;
    const template = clone(state.resetTemplate);
    for (const token of template) {
      if (!token || typeof token.id !== "string" ||
          token._entryId !== undefined || token._sourceStackId !== undefined) {
        return null;
      }
    }
    return template;
  }

  /** Whether this document has ordering metadata and a complete reset template. */
  get canReset(): boolean {
    const state = this.session.state.stack;
    if (!state) return false;
    try {
      assertStackOrdering(state);
      return this._resetTemplate(state) !== null;
    } catch {
      return false;
    }
  }

  /** Construct a facade without initializing or otherwise writing the document. */
  static fromDocument(session: Chronicle): Stack {
    return new Stack(session, [], { autoInit: false });
  }

  get size(): number {
    const state = this._orderingState();
    return state ? stackMembers(state).length : 0;
  }
  get tokens(): IToken[] {
    const stack = this._orderingState();
    if (!stack) return [];
    return stackMembers(stack);
  }
  get drawn(): IToken[] { return this.session.state.stack?.drawn ?? []; }
  get discards(): IToken[] { return this.session.state.stack?.discards ?? []; }

  /**
   * Draw cards from the stack
   * @param n - Number of cards to draw (optional, draws 1 if not specified)
   * @returns Single token if n=1 or undefined, array if n>1
   * @throws Error if n is invalid (negative or not an integer)
   * @emits draw - Emitted with drawn card(s) if successful
   * @emits stack:empty - Emitted if stack is empty when drawing
   */
  draw(n?: number): IToken | IToken[] | undefined {
    if (typeof n === 'number') {
      if (n < 1 || !Number.isInteger(n)) {
        throw new Error(`Invalid draw count: ${n}. Must be a positive integer.`);
      }
      return this._drawMany(n);
    }
    return this._drawSingle();
  }

  private _drawSingle(): IToken | undefined {
    const state = this._orderingState();
    if (!state || stackMembers(state).length === 0) {
      this.emit("stack:empty", { operation: "draw" });
      return undefined;
    }

    let drawnCard: IToken | undefined;
    this.session.change("draw card", (doc) => {
      if (!doc.stack) return;

      const ordered = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, doc.stack.stackRanks);
      if (ordered.length === 0) return;
      const card = ordered[ordered.length - 1];
      const entryId = card._entryId!;
      const drawn = removeStackMember(doc, entryId);
      if (drawn) {
        doc.stack.drawn.push(drawn);
        drawnCard = drawn;
      }
    });
    if (drawnCard) this.emit("draw", drawnCard);
    return drawnCard;
  }

  private _drawMany(n: number): IToken[] {
    const state = this._orderingState();
    if (!state || stackMembers(state).length === 0) {
      this.emit("stack:empty", { operation: "draw", requested: n });
      return [];
    }

    let drawnCards: IToken[] = [];
    this.session.change(`draw ${n} cards`, (doc) => {
      if (!doc.stack) return;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, doc.stack.stackRanks);
      const count = Math.min(n, current.length);
      if (count === 0) return;

      const selected = current.slice(-count);
      const selectedIds = selected.map(card => card._entryId!);
      const cards = selectedIds
        .map(id => removeStackMember(doc, id))
        .filter((card): card is IToken => !!card);
      doc.stack.drawn.push(...cards);
      drawnCards = cards.reverse();
    });

    if (drawnCards.length > 0) {
      this.emit("draw", drawnCards);
      if (drawnCards.length < n) {
        this.emit("stack:insufficient", { requested: n, drawn: drawnCards.length });
      }
    }
    return drawnCards;
  }

  /**
   * Draw multiple cards from the stack
   * @param n - Number of cards to draw
   * @returns Array of drawn tokens
   * @throws Error if n is invalid
   */
  drawMany(n: number): IToken[] {
    if (n < 1 || !Number.isInteger(n)) {
      throw new Error(`Invalid draw count: ${n}. Must be a positive integer.`);
    }
    return this._drawMany(n);
  }

  /**
   * Shuffle the stack
   * @param newSeed - Optional seed for deterministic shuffle
   * @returns this for chaining
   */
  shuffle(newSeed?: number): this {
    const state = this._orderingState();
    if (!state) return this;
    if (newSeed !== undefined) this._seed = newSeed;
    this.session.change("shuffle stack", (doc) => {
      if (!doc.stack) return;
      const shuffled = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, doc.stack.stackRanks);
      shuffleArray(shuffled, this._seed ?? undefined);
      for (let i = 0; i < shuffled.length; i++) {
        doc.stack.stackRanks![shuffled[i]._entryId!] = i;
      }
    });
    this.emit("shuffle", { seed: this._seed });
    return this;
  }

  /**
   * Reset stack to original state
   * @returns this for chaining
   */
  reset(): this {
    const state = this._orderingState();
    if (!state) return this;
    const template = this._resetTemplate(state);
    if (!template) {
      throw new Error("Stack reset template is missing or incomplete.");
    }

    const templateIdentity = canonicalContentFingerprint(template);
    const entries = template.map((token, ordinal) => {
      const entry = sanitizeNominalToken(token);
      entry._entryId = `stack-reset:${templateIdentity}:${ordinal}`;
      return entry;
    });
    const ranks = Object.fromEntries(entries.map((token, index) => [token._entryId!, index]));
    const observedOrdinaryIds = state.stack.map(token => token._entryId!).filter(Boolean);
    const observedResetIds = Object.keys(state.resetEntries ?? {});

    this.session.change("reset stack", (doc) => {
      if (!doc.stack) return;
      const stackRanks = doc.stack.stackRanks!;
      const ordinaryIndexes = observedOrdinaryIds
        .map(id => findEntryIndex(doc.stack!.stack, id))
        .filter(index => index >= 0)
        .sort((a, b) => b - a);
      for (const index of ordinaryIndexes) {
        const [entry] = doc.stack.stack.splice(index, 1);
        if (entry?._entryId) delete stackRanks[entry._entryId];
      }
      if (doc.stack.resetEntries) {
        for (const entryId of observedResetIds) {
          delete doc.stack.resetEntries[entryId];
          delete stackRanks[entryId];
        }
      }
      if (!doc.stack.resetEntries) doc.stack.resetEntries = {};
      for (const entry of entries) {
        doc.stack.resetEntries[entry._entryId!] = entry;
        stackRanks[entry._entryId!] = ranks[entry._entryId!];
      }
      // Drawn/discarded history is reset granularly as well.
      doc.stack.drawn.splice(0, doc.stack.drawn.length);
      doc.stack.discards.splice(0, doc.stack.discards.length);
    });
    this.emit("reset");
    return this;
  }

  /**
   * Burn cards from the top of the stack (move to discard without drawing)
   * @param n - Number of cards to burn
   * @returns Array of burned tokens
   * @throws Error if n is invalid
   */
  burn(n: number = 1): IToken[] {
    if (n < 1 || !Number.isInteger(n)) {
      throw new Error(`Invalid burn count: ${n}. Must be a positive integer.`);
    }

    let burned: IToken[] = [];
    const state = this._orderingState();
    if (!state) return burned;
    this.session.change(`burn ${n} cards`, (doc) => {
      if (!doc.stack) return;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, doc.stack.stackRanks);
      const count = Math.min(n, current.length);
      if (count === 0) return;
      const ordered = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, doc.stack.stackRanks);
      const selectedIds = ordered.slice(-count).map(card => card._entryId!);
      const cards = selectedIds
        .map(id => removeStackMember(doc, id))
        .filter((card): card is IToken => !!card);
      doc.stack.discards.push(...cards);
      burned = cards;
    });
    if (burned.length) this.emit("burn", burned);
    return burned;
  }

  /**
   * Discard a token
   * @param token - Token to discard
   * @returns The discarded token or null
   * @throws Error if token is null/undefined
   */
  discard(token: IToken): IToken | null {
    if (!token) {
      throw new Error("Cannot discard null/undefined token");
    }
    const state = this._orderingState();
    if (!state) return token;
    this.session.change("discard card", (doc) => {
      if (!doc.stack) return;
      doc.stack.discards.push(sanitizeToken(token));
    });
    this.emit("discard", token);
    return token;
  }

  /**
   * Cut the stack at position n
   * @param n - Position to cut at
   * @param options - Cut options (topToBottom direction)
   * @returns this for chaining
   * @throws Error if n is invalid
   */
  cut(n: number = 0, { topToBottom = true }: { topToBottom?: boolean } = {}): this {
    const len = this.size;
    // Throws IndexOutOfBounds when index > len.
    // index 0 and index == len are valid no-ops (rotate_left semantics).
    if (!Number.isInteger(n) || n < 0 || n > len) {
      throw new Error(`Index out of bounds: ${n}`);
    }

    this._orderingState();
    this.session.change("cut stack", (doc) => {
      if (!doc.stack) return;
      const ranks = doc.stack.stackRanks!;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
      const top = current.slice(n);
      const bottom = current.slice(0, n);
      const next = [...top, ...bottom];

      // A cut changes only scalar ranks.  Membership remains in the CRDT list
      // so concurrent inserts/draws are not overwritten.
      next.forEach((entry, rank) => {
        ranks[entry._entryId!] = rank;
      });
    });
    this.emit("stack:cut", { payload: { n, topToBottom } });
    return this;
  }

  /**
   * Insert a card at a specific index
   * @param card - Card to insert
   * @param index - Position to insert at (valid range 0 to size; index == size appends)
   * @returns this for chaining
   * @throws Error if card is null/undefined or index is out of bounds
   */
  insertAt(card: IToken, index: number): this {
    if (!card) {
      throw new Error("Cannot insert null/undefined card");
    }

    // Throws IndexOutOfBounds when index > len.
    // Valid range is 0..=len (index == len appends).
    const len = this.size;
    if (!Number.isInteger(index) || index < 0 || index > len) {
      throw new Error(`Index out of bounds: ${index}`);
    }

    this.session.change("insert card", (doc) => {
      if (!doc.stack) return;
      const ranks = doc.stack.stackRanks!;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
      const entry = sanitizeToken(card);
      entry._entryId = generateEntryId("stack");
      const rank = rankForIndex(current, ranks, index);
      // Append the membership operation.  The sidecar rank is the source of
      // logical position and makes this safe against a concurrent shuffle.
      doc.stack.stack.push(entry);
      ranks[entry._entryId] = rank;
    });
    this.emit("stack:insert", { payload: { card, index } });
    return this;
  }

  /**
   * Remove a card at a specific index
   * @param index - Index of card to remove (valid range 0 to size - 1)
   * @returns The removed token
   * @throws Error if index is out of bounds
   */
  removeAt(index: number): IToken {
    // Throws IndexOutOfBounds when index >= len; does NOT return null on
    // out-of-range remove.
    const len = this.size;
    if (!Number.isInteger(index) || index < 0 || index >= len) {
      throw new Error(`Index out of bounds: ${index}`);
    }

    let removed: IToken | null = null;
    this._orderingState();
    this.session.change("remove card at", (doc) => {
      if (!doc.stack) return;
      const ranks = doc.stack.stackRanks!;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
      const entry = current[index];
      if (!entry) return;
      const entryId = entry._entryId!;
      const item = removeStackMember(doc, entryId);
      if (!item) return;
      removed = item;
    });
    if (removed) this.emit("stack:remove", { payload: { card: removed, index } });
    // Validated index < len above, so doc.stack exists and splice returns an item.
    return removed!;
  }

  /**
   * Swap two cards at indices i and j
   * @param i - First index
   * @param j - Second index
   * @returns this for chaining
   * @throws Error if indices are invalid
   */
  swap(i: number, j: number): this {
    const len = this.size;
    if (i < 0 || j < 0 || i >= len || j >= len) {
      throw new Error(`Invalid swap indices: i=${i}, j=${j}. Valid range: 0 to ${len - 1}.`);
    }

    this.session.change("swap cards", (doc) => {
      if (!doc.stack) return;
      const ranks = doc.stack.stackRanks!;
      const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
      if (i < 0 || j < 0 || i >= current.length || j >= current.length) return;
      const next = current.slice();
      [next[i], next[j]] = [next[j], next[i]];
      next.forEach((entry, rank) => {
        ranks[entry._entryId!] = rank;
      });
    });
    this.emit("stack:swap", { payload: { i, j } });
    return this;
  }

  /**
   * Reverse a range of cards in the stack
   * @param i - Start index
   * @param j - End index
   * @returns this for chaining
   * @throws Error if indices are invalid
   */
  reverseRange(i: number, j: number): this {
    const len = this.size;
    if (i < 0 || j < 0 || i >= len || j >= len) {
      throw new Error(`Invalid reverse range: i=${i}, j=${j}. Valid range: 0 to ${len - 1}.`);
    }
    if (i === j) {
      // Reversing a single element is a no-op
      return this;
    }

    this.session.change("reverse range", (doc) => {
      if (!doc.stack) return;
      const ranks = doc.stack.stackRanks!;
      const stack = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
      const [a, b] = i < j ? [i, j] : [j, i];
      const segment = stack.splice(a, b - a + 1);
      segment.reverse();
      stack.splice(a, 0, ...segment);
      stack.forEach((entry, rank) => {
        ranks[entry._entryId!] = rank;
      });
    });
    this.emit("stack:reverseRange", { payload: { i, j } });
    return this;
  }

  /**
   * Serialize stack to JSON
   * @returns CRDT stack state
   */
  toJSON(): unknown {
    const state = this._orderingState();
    if (!state) return state;
    return {
      ...state,
      stack: stackMembers(state),
    };
  }
}
