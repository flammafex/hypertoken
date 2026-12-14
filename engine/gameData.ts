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

export function isPlainObject(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// Freeze a detached copy, never the caller's data or the document itself.
export function snapshot<T>(value: T, orderedKeys = false): T {
  const json = JSON.stringify(value, (_key, part) => {
    if (typeof part === "number" && !Number.isFinite(part)) {
      throw new TypeError("Game data requires finite numbers.");
    }
    if (typeof part === "function" || typeof part === "symbol" ||
        (part !== null && typeof part === "object" && !Array.isArray(part) && !isPlainObject(part))) {
      throw new TypeError("Game data must be plain JSON.");
    }
    return part;
  });
  return JSON.parse(json, (_key, part) => {
    if (part === null || typeof part !== "object") return part;
    if (orderedKeys && !Array.isArray(part)) {
      return Object.freeze(Object.fromEntries(Object.keys(part).sort().map(key => [key, part[key]])));
    }
    return Object.freeze(part);
  });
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

export function synchronous<T>(value: T, name: string): T {
  if (value && typeof (value as { then?: unknown }).then === "function") {
    // Observe a possible rejection before discarding the invalid result.
    void Promise.resolve(value).catch(() => {});
    throw new TypeError(`${name} must be synchronous.`);
  }
  return value;
}
