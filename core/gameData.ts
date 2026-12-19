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

/** A recursively frozen JSON value, preserving the shape of arrays and tuples. */
export type DeepReadonly<T> = T extends object ? { readonly [Key in keyof T]: DeepReadonly<T[Key]> } : T;

/** Inference must not turn an async setup or view into a game with a Promise for state. */
export type Synchronous<T> = T & (T extends PromiseLike<unknown> ? never : unknown);

export function isPlainObject(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** Read a field without invoking application getters or serialization hooks. */
export function dataProperty(object: object, key: PropertyKey, label: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError(`${label} must contain only JSON data properties.`);
  }
  return descriptor.value;
}

type SnapshotOptions = {
  label?: string;
  orderedKeys?: boolean;
  mutable?: boolean;
  /** Positions must survive document encoding. Only Chronicle reads have private symbol metadata. */
  source?: "input" | "position" | "document";
};

// Reject values that the document would silently turn into other types or text.
// In Unicode mode this matches unpaired surrogates, not valid surrogate pairs.
const unpairedSurrogate = /[\uD800-\uDFFF]/u;

/** Validate while copying. JSON.stringify would call toJSON and erase invalid fields first. */
export function snapshot<T>(value: T, options: SnapshotOptions & { mutable: true }): T;
export function snapshot<T>(value: T | DeepReadonly<T>, options?: SnapshotOptions): DeepReadonly<T>;
export function snapshot<T>(value: T, {
  label = "Game data", orderedKeys = false, mutable = false, source = "input",
}: SnapshotOptions = {}): unknown {
  const parents = new Set<object>();
  // Build the diagnostic only along a failing path, never by inspecting
  // application values a second time (getters and proxies may have effects).
  let path = "";
  function child(parent: object, key: string | number): unknown {
    try {
      return copy(dataProperty(parent, key, label));
    } catch (error) {
      const segment = typeof key === "number" ? `[${key}]`
        : /^[a-zA-Z_$][\w$]*$/.test(key) ? `.${key}` : `[${JSON.stringify(key)}]`;
      path = segment + path;
      throw error;
    }
  }

  function copy(part: unknown): unknown {
    if (part === null || typeof part === "boolean") return part;
    if (typeof part === "string") {
      if (source !== "input" && unpairedSurrogate.test(part)) {
        throw new TypeError(`${label} requires well-formed Unicode strings.`);
      }
      return part;
    }
    if (typeof part === "number") {
      if (!Number.isFinite(part)) throw new TypeError(`${label}: JSON requires finite numbers.`);
      // The pinned document codec returns a bigint starting at MAX_SAFE_INTEGER.
      if (source !== "input" && (part < Number.MIN_SAFE_INTEGER || part >= Number.MAX_SAFE_INTEGER)) {
        throw new TypeError(`${label} contains an integer outside the document number range.`);
      }
      return part === 0 ? 0 : part;
    }
    if (typeof part !== "object" || parents.has(part)) {
      throw new TypeError(`${label} must contain only acyclic JSON data.`);
    }
    parents.add(part);
    const keys = source === "document" ? Object.getOwnPropertyNames(part) : Reflect.ownKeys(part);
    let result: object;
    if (Array.isArray(part)) {
      if (Object.getPrototypeOf(part) !== Array.prototype || keys.length !== part.length + 1) {
        throw new TypeError(`${label} must contain only dense arrays without extra properties.`);
      }
      const items: unknown[] = [];
      for (let i = 0; i < part.length; i++) items.push(child(part, i));
      result = items;
    } else {
      if (!isPlainObject(part)) throw new TypeError(`${label} must contain only plain JSON objects.`);
      const fields: [string, unknown][] = [];
      for (const key of keys) {
        if (typeof key !== "string") throw new TypeError(`${label} must contain only string keys.`);
        if (source !== "input" && (key === "__proto__" || unpairedSurrogate.test(key))) {
          throw new TypeError(`${label} contains an unsupported document key.`);
        }
        fields.push([key, child(part, key)]);
      }
      if (orderedKeys) fields.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      result = Object.fromEntries(fields);
    }
    parents.delete(part);
    return mutable ? result : Object.freeze(result);
  }

  try {
    return copy(value);
  } catch (error) {
    if (!path || !(error instanceof TypeError)) throw error;
    throw new TypeError(`${error.message} At ${path.replace(/^\./, "")}.`, { cause: error });
  }
}

/** Copy an already validated snapshot, without repeating descriptor and cycle checks. */
export function detached<T>(value: T, orderedKeys = false): T {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return Object.freeze(value.map(item => detached(item, orderedKeys))) as T;
  const keys = Object.keys(value) as (keyof T & string)[];
  // Only positions request ordering, and position validation excludes "__proto__".
  // Spread defines own data properties for arbitrary player view keys.
  const copy = orderedKeys ? {} as T : { ...value };
  if (orderedKeys) keys.sort();
  for (const key of keys) copy[key] = detached(value[key], orderedKeys);
  return Object.freeze(copy);
}

/** Compare JSON snapshots by value. Object key order is insignificant; array order matters. */
export function sameGameData(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" ||
      Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every(key =>
    Object.hasOwn(right, key) &&
    sameGameData((left as Record<string, unknown>)[key], (right as Record<string, unknown>)[key]));
}

/** Checking a callback result for a promise must not execute a data getter. */
export function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  if (!value || (typeof value !== "object" && typeof value !== "function")) return false;
  const then = Object.getOwnPropertyDescriptor(value, "then");
  if (then && !Object.hasOwn(then, "value")) throw new TypeError("Expected a data property for then.");
  return typeof (value as PromiseLike<T>).then === "function";
}

export function synchronous<T>(value: T, name: string): T {
  if (isPromiseLike(value)) {
    // Observe a possible rejection before discarding the invalid result.
    void Promise.resolve(value).catch(() => {});
    throw new TypeError(`${name} must be synchronous.`);
  }
  return value;
}
