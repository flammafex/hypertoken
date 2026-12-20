/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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

import { isPlainObject, snapshot, type DeepReadonly } from "./gameData.js";
import type { GameRandom } from "../engine/GameRandom.js";

export { loadTokenSetJSON, parseTokenSetObject } from "./loaders/tokenSetLoader.js";
export type { ParsedTokenSet, TokenSetInput } from "./loaders/tokenSetLoader.js";

export interface Identified {
  readonly id: string;
}

type TokenFields<Data> = Identified & { readonly data: Data };

export type ModelToken<Data extends object = object> = TokenFields<DeepReadonly<Data>>;
export type ComposedToken<Data extends object = object> = ModelToken<Data> & {
  readonly _mergedFrom: readonly string[];
};
export type SplitToken<Data extends object = object> = ModelToken<Data> & {
  readonly _splitFrom: string;
};
export type Ordered<T extends Identified> = readonly DeepReadonly<T>[];
export type Zones<T extends Identified, Name extends string = string> = Readonly<Record<Name, Ordered<T>>>;

function position<T>(value: T, label: string): DeepReadonly<T> {
  return snapshot<T>(value, { label, source: "position" });
}

function requireName(value: unknown, label: string): asserts value is string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${label} must be a nonblank string.`);
  }
}

function itemId(item: unknown): string {
  if (!isPlainObject(item) || !Object.hasOwn(item as object, "id")) {
    throw new TypeError("A model item must be a plain object with its own ID.");
  }
  const id = (item as Identified).id;
  requireName(id, "Item ID");
  return id;
}

function collectIds(items: unknown, seen = new Set<string>()): Set<string> {
  if (!Array.isArray(items)) throw new TypeError("A model collection must be an array.");
  for (const item of items) {
    const id = itemId(item);
    if (seen.has(id)) throw new TypeError(`Duplicate item ID: ${JSON.stringify(id)}.`);
    seen.add(id);
  }
  return seen;
}

function requireTokenData(data: unknown): void {
  if (!isPlainObject(data)) throw new TypeError("Token data must be a plain JSON object.");
}

/** Create a detached token; the caller supplies its stable ID. */
export function token(id: string, data?: undefined): ModelToken<Record<string, never>>;
export function token<Data extends object>(id: string, data: Data): ModelToken<Data>;
export function token<Data extends object>(id: string, data: Data | undefined): ModelToken<Data | Record<string, never>>;
export function token(id: string, data: object = {}): ModelToken {
  requireName(id, "Token ID");
  requireTokenData(data);
  return position({ id, data }, "Token");
}

function newToken<Data extends object>(output: ModelToken<Data>, parents: ReadonlySet<string>): ModelToken<Data> {
  const id = itemId(output);
  if (parents.has(id)) throw new TypeError(`Output reuses a parent ID: ${JSON.stringify(id)}.`);
  if (!Object.hasOwn(output, "data")) throw new TypeError("A derived token must have its own data.");
  requireTokenData(output.data);
  return { id, data: output.data };
}

/** Build a new token that records only the given parents' IDs, in input order. */
export function compose<Data extends object>(
  parents: readonly Identified[], output: TokenFields<Data>,
): ComposedToken<Data> {
  const ids = collectIds(position(parents, "Compose parents"));
  if (!ids.size) throw new RangeError("Compose requires at least one parent.");
  return Object.freeze({
    ...newToken<Data>(position(output, "Compose output"), ids),
    _mergedFrom: Object.freeze([...ids]),
  });
}

/** Build new tokens that record only the given parent's ID. */
export function split<Data extends object>(
  parent: Identified, outputs: readonly TokenFields<Data>[],
): readonly SplitToken<Data>[] {
  const parentId = itemId(position(parent, "Split parent"));
  const copy = position<readonly TokenFields<Data>[]>(outputs, "Split outputs");
  const outputIds = collectIds(copy);
  if (!outputIds.size) throw new RangeError("Split requires at least one output.");
  const parents = new Set([parentId]);
  return Object.freeze(copy.map(output => Object.freeze({
    ...newToken<Data>(output, parents),
    _splitFrom: parentId,
  })));
}

/** Copy a collection without changing its order. IDs must be distinct. */
export function ordered<T extends Identified>(items: readonly T[]): Ordered<T> {
  const copy = position<readonly T[]>(items, "Ordered collection");
  collectIds(copy);
  return copy;
}

/** Draw exactly `count` items from the front, leaving the input intact. */
export function draw<T extends Identified>(
  items: readonly T[], count = 1,
): { readonly drawn: Ordered<T>; readonly rest: Ordered<T> } {
  const copy = ordered(items);
  if (!Number.isSafeInteger(count) || count < 0 || count > copy.length) {
    throw new RangeError("Draw count must be a whole number from zero to the collection length.");
  }
  return Object.freeze({
    drawn: Object.freeze(copy.slice(0, count)),
    rest: Object.freeze(copy.slice(count)),
  });
}

/** Copy named collections, requiring IDs to be distinct across all zones. */
export function zones<T extends Identified, Name extends string>(
  collections: Readonly<Record<Name, readonly T[]>>,
): Zones<T, Name> {
  // DeepReadonly maps through the generic record to each collection's items.
  const copy = position(collections, "Zones") as Zones<T, Name>;
  if (!isPlainObject(copy)) throw new TypeError("Zones must be a plain object.");
  const seen = new Set<string>();
  for (const name of Object.keys(copy) as Name[]) {
    requireName(name, "Zone name");
    collectIds(copy[name], seen);
  }
  return copy;
}

/** Move one item by ID from an existing zone to the end of another existing zone. */
export function transfer<T extends Identified, Name extends string>(
  collections: Readonly<Record<Name, readonly T[]>>, from: NoInfer<Name>, to: NoInfer<Name>, id: string,
): Zones<T, Name> {
  requireName(from, "Source zone");
  requireName(to, "Destination zone");
  requireName(id, "Item ID");
  position([from, to, id], "Zone transfer");
  const copy = zones<T, Name>(collections);
  if (!Object.hasOwn(copy, from) || !Object.hasOwn(copy, to)) {
    throw new RangeError("Zone transfer requires existing source and destination zones.");
  }
  if (from === to) throw new RangeError("Zone transfer requires two different zones.");
  const source = copy[from];
  const index = source.findIndex(item => item.id === id);
  if (index < 0) {
    throw new RangeError(`Item ${JSON.stringify(id)} is not in zone ${JSON.stringify(from)}.`);
  }
  return Object.freeze({
    ...copy,
    [from]: Object.freeze([...source.slice(0, index), ...source.slice(index + 1)]),
    [to]: Object.freeze([...copy[to], source[index]]),
  });
}

/** Join collections in input order. Shuffle only if given a callback's GameRandom. */
export function drawPool<T extends Identified>(
  collections: readonly (readonly T[])[], random?: GameRandom,
): Ordered<T> {
  const copy = position<readonly (readonly T[])[]>(collections, "Draw pool");
  if (!Array.isArray(copy)) throw new TypeError("Draw pool collections must be an array.");
  const ids = new Set<string>();
  for (const items of copy) collectIds(items, ids);
  const pool = Object.freeze(copy.flat());
  if (random === undefined) return pool;
  const shuffled = [...random.shuffle(pool)];
  const remaining = new Set(pool);
  if (shuffled.length !== pool.length || !shuffled.every(item => remaining.delete(item))) {
    throw new TypeError("Draw pool shuffle must return a permutation of its items.");
  }
  return Object.freeze(shuffled);
}
