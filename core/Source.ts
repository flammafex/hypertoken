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
 * core/Source.ts
 */
import { Emitter } from "./events.js";
import { shuffleArray } from "./random.js";
import { Stack } from "./Stack.js";
import { Chronicle } from "./Chronicle.js";
import { IToken, ISourceState, ReshufflePolicy } from "./types.js";
import { sanitizeToken, sanitizeNominalToken, clone } from "./serialize.js";
import {
  deleteRanks,
  findEntryIndex,
  generateEntryId,
  orderedEntriesUnion,
  assertSourceOrdering,
  ORDERING_VERSION,
} from "./order.js";

export interface SourceOptions {
  autoInit?: boolean;
}

function sourceEntry(token: IToken, stackId: string): IToken {
  const copy = sanitizeToken(token);
  // A source copy is a new membership entry even when nominal token IDs are
  // duplicated or the source was built from a Stack entry.
  copy._entryId = generateEntryId("source-entry");
  copy._sourceStackId = stackId;
  return copy;
}

function resetSourceEntry(token: IToken, stackId: string, ordinal: number): IToken {
  const copy = sanitizeToken(token);
  copy._entryId = `source-reset:${stackId}:${ordinal}`;
  copy._sourceStackId = stackId;
  return copy;
}

function appendRank(ranks: Record<string, number>): number {
  let max = -1;
  for (const key of Object.keys(ranks)) {
    const rank = ranks[key];
    if (typeof rank === "number" && Number.isFinite(rank)) max = Math.max(max, rank);
  }
  return max + 1;
}

function sourceMembers(state: ISourceState): IToken[] {
  const activeResetEntries: Record<string, IToken> = {};
  for (const stackId of state.stackIds) {
    const child = state.resetEntries?.[stackId];
    if (!child) continue;
    for (const entryId of Object.keys(child)) activeResetEntries[entryId] = child[entryId];
  }
  return orderedEntriesUnion(state.tokens, activeResetEntries, state.tokenRanks);
}

/** Remove one Source member from its ordinary list or active keyed child map. */
function removeSourceMember(doc: any, entryId: string): IToken | undefined {
  const listIndex = findEntryIndex(doc.source.tokens, entryId);
  if (listIndex >= 0) {
    const [entry] = doc.source.tokens.splice(listIndex, 1);
    delete doc.source.tokenRanks![entryId];
    return entry ? clone(entry) : undefined;
  }
  const resetEntries = doc.source.resetEntries;
  if (resetEntries) {
    for (const stackId of Object.keys(resetEntries)) {
      const child = resetEntries[stackId];
      if (child && child[entryId]) {
        const entry = clone(child[entryId]);
        delete child[entryId];
        delete doc.source.tokenRanks![entryId];
        return entry;
      }
    }
  }
  return undefined;
}

/**
 * Source: CRDT-backed multi-stack randomness source.
 *
 * `source.tokens` is membership.  `source.tokenRanks` is the independently
 * mergeable logical order.  Shuffles and auto-reshuffles update only rank
 * scalars, preserving concurrent draws and additions to the membership list.
 */
export class Source extends Emitter {
  public readonly session: Chronicle;
  private _stacks: Stack[];
  private _stackIds: string[];
  private _stackIdByStack: WeakMap<Stack, string>;

  constructor(session: Chronicle, stacks: Stack[] = [], { autoInit = true }: SourceOptions = {}) {
    super();
    this.session = session;
    this._stacks = stacks.slice();
    this._stackIdByStack = new WeakMap();

    const existing = this.session.state.source;
    if (autoInit && !existing) {
      this._stackIds = stacks.map(() => generateEntryId("source-stack"));
      stacks.forEach((stack, index) => this._stackIdByStack.set(stack, this._stackIds[index]));
      const tokens: IToken[] = [];
      for (let i = 0; i < stacks.length; i++) {
        for (const token of stacks[i].tokens ?? []) {
          tokens.push(sourceEntry(token, this._stackIds[i]));
        }
      }
      const tokenRanks = Object.fromEntries(tokens.map((token, index) => [token._entryId!, index]));
      const resetTemplates = Object.fromEntries(
        stacks.map((stack, index) => [
          this._stackIds[index],
          (stack.tokens ?? []).map(token => sanitizeNominalToken(token)),
        ]),
      );
      this.session.change("initialize source", (doc) => {
        doc.source = {
          stackIds: this._stackIds,
          tokens,
          burned: [],
          seed: null,
          reshufflePolicy: { threshold: null, mode: "auto" },
          orderingVersion: ORDERING_VERSION,
          tokenRanks,
          resetTemplates,
        };
      });
    } else {
      const ids = existing?.stackIds ?? [];
      this._stackIds = stacks.map((_, index) => ids[index] ?? generateEntryId("source-stack"));
      if (existing?.orderingVersion === ORDERING_VERSION) {
        stacks.forEach((stack, index) => this._stackIdByStack.set(stack, this._stackIds[index]));
      }
    }
  }

  get tokens(): IToken[] {
    const source = this.session.state.source;
    if (!source) return [];
    assertSourceOrdering(source);
    return sourceMembers(source);
  }
  get burned(): IToken[] { return this.session.state.source?.burned ?? []; }
  get seed(): number | null { return this.session.state.source?.seed ?? null; }
  get policy(): ReshufflePolicy {
    return this.session.state.source?.reshufflePolicy ?? { threshold: null, mode: "auto" };
  }

  private _orderingState(): ISourceState | undefined {
    const source = this.session.state.source;
    if (source) assertSourceOrdering(source);
    return source;
  }

  /** Construct a facade without initializing or otherwise writing the document. */
  static fromDocument(session: Chronicle): Source {
    return new Source(session, [], { autoInit: false });
  }

  /** Return validated copies of every persisted nominal reset template. */
  private _resetTemplates(source: ISourceState): Record<string, IToken[]> | null {
    const templates = source.resetTemplates;
    if (!templates || typeof templates !== "object" || Array.isArray(templates)) return null;

    const result: Record<string, IToken[]> = {};
    for (const stackId of source.stackIds) {
      const template = templates[stackId];
      if (!Array.isArray(template)) return null;
      const copy = clone(template);
      for (const token of copy) {
        if (!token || typeof token.id !== "string" ||
            token._entryId !== undefined || token._sourceStackId !== undefined) {
          return null;
        }
      }
      result[stackId] = copy;
    }
    return result;
  }

  private _activeResetEntries(source: ISourceState): Record<string, IToken> {
    const active: Record<string, IToken> = {};
    for (const stackId of source.stackIds) {
      const child = source.resetEntries?.[stackId];
      if (!child) continue;
      for (const entryId of Object.keys(child)) active[entryId] = child[entryId];
    }
    return active;
  }

  addStack(stack: Stack): this {
    return this.addStacks([stack]);
  }

  /** Add multiple stacks while preserving concurrent source membership edits. */
  addStacks(stacks: Stack[]): this {
    if (!stacks || stacks.length === 0) return this;
    for (const stack of stacks) {
      if (!stack) throw new Error("Cannot add null/undefined stack to Source");
    }

    const sourceState = this._orderingState();
    if (!sourceState) return this;

    const added = stacks.map(stack => ({
      stack,
      stackId: generateEntryId("source-stack"),
      tokens: (stack.tokens ?? []).map(token => token),
    }));
    this.session.change("add stacks to source", (doc) => {
      if (!doc.source) return;
      const ranks = doc.source.tokenRanks!;
      if (!doc.source.resetTemplates) doc.source.resetTemplates = {};
      const resetTemplates = doc.source.resetTemplates!;
      for (const item of added) {
        doc.source.stackIds.push(item.stackId);
        resetTemplates[item.stackId] = item.tokens.map(token => sanitizeNominalToken(token));
        for (const token of item.tokens) {
          const entry = sourceEntry(token, item.stackId);
          doc.source.tokens.push(entry);
          ranks[entry._entryId!] = appendRank(ranks);
        }
      }
    });

    this._stacks.push(...stacks);
    this._stackIds.push(...added.map(item => item.stackId));
    added.forEach(item => this._stackIdByStack.set(item.stack, item.stackId));

    for (const item of added) {
      this.emit("source:addStack", { payload: { stackId: item.stackId } });
    }
    return this;
  }

  /** Remove precisely the source entries belonging to a persisted stack ID. */
  removeStackById(stackId: string): this {
    const sourceState = this._orderingState();
    if (!sourceState) throw new Error("Source has not been initialized.");
    if (typeof stackId !== "string" || !sourceState.stackIds.includes(stackId)) {
      throw new Error("Stack ID is not bound in Source");
    }

    const observedOrdinaryIds = sourceState.tokens
      .filter(token => token._sourceStackId === stackId)
      .map(token => token._entryId!)
      .filter(Boolean);
    const observedResetIds = Object.keys(sourceState.resetEntries?.[stackId] ?? {});

    this.session.change("remove stack from source", (doc) => {
      if (!doc.source) return;
      const ranks = doc.source.tokenRanks!;
      const indexes = observedOrdinaryIds
        .map(id => findEntryIndex(doc.source!.tokens, id))
        .filter(index => index >= 0)
        .sort((a, b) => b - a);
      for (const index of indexes) {
        const [entry] = doc.source.tokens.splice(index, 1);
        if (entry?._entryId) delete ranks[entry._entryId];
      }
      const child = doc.source.resetEntries?.[stackId];
      if (child) {
        for (const entryId of observedResetIds) {
          delete child[entryId];
          delete ranks[entryId];
        }
      }

      const stackIndex = doc.source.stackIds.findIndex(id => id === stackId);
      if (stackIndex >= 0) doc.source.stackIds.splice(stackIndex, 1);
      if (doc.source.resetTemplates) delete doc.source.resetTemplates[stackId];
      if (doc.source.resetEntries) delete doc.source.resetEntries[stackId];
      // Keep this explicit for documents whose rank map was just initialized.
      deleteRanks(ranks, [...observedOrdinaryIds, ...observedResetIds]);
    });

    const remaining = this._stacks
      .map((stack, index) => ({ stack, stackId: this._stackIds[index] }))
      .filter(binding => binding.stackId !== stackId);
    this._rebindStackBindings(remaining);

    this.emit("source:removeStack", { payload: { stackId } });
    return this;
  }

  /** Remove a stack using its compatible facade binding. */
  removeStack(stack: Stack): this {
    const stackId = this._stackIdByStack.get(stack);
    if (!stackId) throw new Error("Stack has no stable identity in Source");
    return this.removeStackById(stackId);
  }

  burn(n: number = 1): IToken[] {
    if (n < 1 || !Number.isInteger(n)) {
      throw new Error(`Invalid burn count: ${n}. Must be a positive integer.`);
    }
    const sourceState = this._orderingState();
    if (!sourceState) return [];
    const available = sourceMembers(sourceState).length;
    if (n > available) {
      throw new Error(`Invalid operation: Cannot burn ${n} from source of ${available}`);
    }

    let burned: IToken[] = [];
    this.session.change(`burn ${n} cards from source`, (doc) => {
      if (!doc.source) return;
      const ranks = doc.source.tokenRanks!;
      const current = orderedEntriesUnion(
        doc.source.tokens,
        this._activeResetEntries(doc.source),
        ranks,
      );
      const ids = current.slice(-n).map(token => token._entryId!);
      burned = ids.map(id => removeSourceMember(doc, id)).filter((entry): entry is IToken => !!entry);
      doc.source.burned.push(...burned);
    });

    if (burned.length > 0) this.emit("source:burn", { payload: { count: burned.length } });
    return burned;
  }

  shuffle(newSeed?: number): this {
    const sourceState = this._orderingState();
    if (!sourceState) return this;
    this.session.change("shuffle source", (doc) => {
      if (!doc.source) return;
      if (newSeed !== undefined) doc.source.seed = newSeed;
      const ranks = doc.source.tokenRanks!;
      const entries = orderedEntriesUnion(doc.source.tokens, this._activeResetEntries(doc.source), ranks);
      shuffleArray(entries, doc.source.seed);
      for (let i = 0; i < entries.length; i++) ranks[entries[i]._entryId!] = i;
    });

    this.emit("shuffle", { seed: this.seed });
    return this;
  }

  reshuffleWhen(threshold: number, { mode = "auto" }: { mode?: "auto" | "manual" } = {}): this {
    if (threshold < 0) {
      throw new Error(`Invalid reshuffle threshold: ${threshold}. Must be non-negative.`);
    }
    const sourceState = this._orderingState();
    if (!sourceState) return this;

    this.session.change("set reshuffle policy", (doc) => {
      if (!doc.source) return;
      doc.source.reshufflePolicy = { threshold, mode };
    });

    this.emit("source:policy", { payload: { threshold, mode } });
    return this;
  }

  draw(n: number = 1): IToken | IToken[] | undefined {
    if (n < 1 || !Number.isInteger(n)) {
      throw new Error(`Invalid draw count: ${n}. Must be a positive integer.`);
    }
    const sourceState = this._orderingState();
    if (!sourceState) return undefined;
    const available = sourceMembers(sourceState).length;
    if (n > available) {
      throw new Error(`Invalid operation: Cannot draw ${n} from source of ${available}`);
    }

    let drawn: IToken[] = [];
    let reshuffled = false;
    this.session.change(`draw ${n} from source`, (doc) => {
      if (!doc.source) return;
      const ranks = doc.source.tokenRanks!;
      const current = orderedEntriesUnion(
        doc.source.tokens,
        this._activeResetEntries(doc.source),
        ranks,
      );
      const ids = current.slice(-n).map(token => token._entryId!);
      drawn = ids.map(id => removeSourceMember(doc, id))
        .filter((entry): entry is IToken => !!entry)
        .reverse();

      const policy = doc.source.reshufflePolicy;
      if (policy.threshold !== null &&
          orderedEntriesUnion(doc.source.tokens, this._activeResetEntries(doc.source), ranks).length <= policy.threshold &&
          policy.mode === "auto") {
        const remaining = orderedEntriesUnion(doc.source.tokens, this._activeResetEntries(doc.source), ranks);
        shuffleArray(remaining, doc.source.seed);
        for (let i = 0; i < remaining.length; i++) ranks[remaining[i]._entryId!] = i;
        reshuffled = true;
      }
    });

    if (reshuffled) this.emit("source:reshuffled", { payload: { reason: "threshold" } });
    if (drawn.length > 0) this.emit("source:draw", { payload: { count: drawn.length } });
    return n === 1 ? drawn[0] : drawn;
  }

  reset(): this {
    const sourceState = this._orderingState();
    if (!sourceState) return this;
    const templates = this._resetTemplates(sourceState);
    if (!templates) {
      throw new Error("Source reset templates are missing or incomplete.");
    }

    const resetEntries: Record<string, Record<string, IToken>> = {};
    for (const stackId of sourceState.stackIds) {
      const template = templates[stackId];
      resetEntries[stackId] = {};
      for (let ordinal = 0; ordinal < template.length; ordinal++) {
        const entry = resetSourceEntry(template[ordinal], stackId, ordinal);
        resetEntries[stackId][entry._entryId!] = entry;
      }
    }
    const allResetEntries = sourceState.stackIds.flatMap(stackId =>
      Object.values(resetEntries[stackId]),
    );
    const observedOrdinaryIds = sourceState.tokens.map(token => token._entryId!).filter(Boolean);
    const observedResetIds: Record<string, string[]> = {};
    for (const stackId of sourceState.stackIds) {
      observedResetIds[stackId] = Object.keys(sourceState.resetEntries?.[stackId] ?? {});
    }
    const tokenRanks = Object.fromEntries(allResetEntries.map((token, index) => [token._entryId!, index]));

    this.session.change("reset source", (doc) => {
      if (!doc.source) return;
      const ranks = doc.source.tokenRanks!;
      const ordinaryIndexes = observedOrdinaryIds
        .map(id => findEntryIndex(doc.source!.tokens, id))
        .filter(index => index >= 0)
        .sort((a, b) => b - a);
      for (const index of ordinaryIndexes) {
        const [entry] = doc.source.tokens.splice(index, 1);
        if (entry?._entryId) delete ranks[entry._entryId];
      }
      if (!doc.source.resetEntries) doc.source.resetEntries = {};
      for (const stackId of sourceState.stackIds) {
        if (!doc.source.resetEntries[stackId]) doc.source.resetEntries[stackId] = {};
        const child = doc.source.resetEntries[stackId]!;
        for (const entryId of observedResetIds[stackId]) {
          delete child[entryId];
          delete ranks[entryId];
        }
        for (const entry of Object.values(resetEntries[stackId])) {
          child[entry._entryId!] = entry;
          ranks[entry._entryId!] = tokenRanks[entry._entryId!];
        }
      }
      doc.source.burned.splice(0, doc.source.burned.length);
    });

    this.emit("source:reset", { payload: { size: this.tokens.length } });
    return this;
  }

  inspect(): ISourceState & { stacks: number } {
    const state = this._orderingState();
    return {
      stacks: state?.stackIds.length ?? 0,
      stackIds: state?.stackIds ?? [],
      tokens: state ? sourceMembers(state) : [],
      burned: state?.burned ?? [],
      seed: state?.seed ?? null,
      reshufflePolicy: state?.reshufflePolicy ?? { threshold: null, mode: "auto" },
      tokenRanks: state?.tokenRanks,
      resetTemplates: state?.resetTemplates,
    };
  }

  /** Internal facade rebinding performed only after a successful migration. */
  _rebindStackBindings(bindings: readonly { stackId: string; stack: Stack }[]): void {
    this._stacks = bindings.map(binding => binding.stack);
    this._stackIds = bindings.map(binding => binding.stackId);
    this._stackIdByStack = new WeakMap();
    for (const binding of bindings) this._stackIdByStack.set(binding.stack, binding.stackId);
  }

  toJSON(): ISourceState & { type: string; stacks: number } {
    const state = this._orderingState();
    return {
      type: "Source",
      stacks: state?.stackIds.length ?? 0,
      stackIds: state?.stackIds ?? [],
      tokens: state ? sourceMembers(state) : [],
      burned: state?.burned ?? [],
      seed: state?.seed ?? null,
      reshufflePolicy: state?.reshufflePolicy ?? { threshold: null, mode: "auto" },
      tokenRanks: state?.tokenRanks,
      resetTemplates: state?.resetTemplates,
    };
  }
}
