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

import { sameGameData } from "./gameData.js";

export type JsonValue = string | number | boolean | null | JsonObject | JsonValue[];
type JsonObject = { [key: string]: JsonValue };

function isMap(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Compare detached JSON. Resolve live paths lazily so unchanged subtrees aren't accessed. */
export function reconcileValue<Key extends string | number>(
  parent: () => Record<Key, JsonValue>, key: Key, before: JsonValue | undefined, after: JsonValue,
): void {
  if (before === after) return;
  if (Array.isArray(before) && Array.isArray(after)) {
    let list: JsonValue[] | undefined;
    reconcileList(() => list ??= parent()[key] as JsonValue[], before, after);
  } else if (isMap(before) && isMap(after)) {
    let map: JsonObject | undefined;
    const live = () => map ??= parent()[key] as JsonObject;
    for (const name of Object.keys(before)) {
      if (!Object.hasOwn(after, name)) delete live()[name];
    }
    for (const name of Object.keys(after)) {
      reconcileValue(live, name, Object.hasOwn(before, name) ? before[name] : undefined, after[name]);
    }
  } else {
    parent()[key] = after;
  }
}

const INSERT_BATCH_SIZE = 256;

function reconcileList(live: () => JsonValue[], before: JsonValue[], after: JsonValue[]): void {
  if (before.length === after.length) {
    for (let i = 0; i < after.length; i++) reconcileValue(live, i, before[i], after[i]);
    return;
  }

  // Preserve common entries on either side of the changed range, even if they shift.
  let start = 0;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (start < beforeEnd && start < afterEnd && sameGameData(before[start], after[start])) start++;
  while (beforeEnd > start && afterEnd > start && sameGameData(before[beforeEnd - 1], after[afterEnd - 1])) {
    beforeEnd--;
    afterEnd--;
  }
  const list = live();
  if (beforeEnd > start) list.splice(start, beforeEnd - start);
  for (let i = start; i < afterEnd; i += INSERT_BATCH_SIZE) {
    list.splice(i, 0, ...after.slice(i, Math.min(i + INSERT_BATCH_SIZE, afterEnd)));
  }
}
