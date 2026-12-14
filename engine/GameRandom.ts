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

import { randomBytes } from "node:crypto";
import { mixMulberry32, MULBERRY32_INCREMENT } from "../core/random.js";

const WORD_RANGE = 0x1_0000_0000;
export const GAME_RANDOM_ALGORITHM = "mulberry32-v1";

export interface GameRandom {
  /** Draw a number in [0, 1). */
  readonly next: () => number;
  /** Draw an integer in [0, maxExclusive), with a bound from 1 to 2**32. */
  readonly int: (maxExclusive: number) => number;
  /** Return a shuffled copy without modifying the input. */
  readonly shuffle: <T>(items: readonly T[]) => T[];
}

export function isUint32(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value < WORD_RANGE;
}

export function generateGameSeed(): number {
  const bytes = randomBytes(4);
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, true);
}

/** A callback-local copy. The caller decides whether to commit its final cursor. */
export function createGameRandom(initial: number) {
  let cursor = initial;
  let open = true;

  function requireOpen(): void {
    if (!open) throw new Error("Game randomness is no longer available outside its callback.");
  }

  function word(): number {
    requireOpen();
    cursor = (cursor + MULBERRY32_INCREMENT) >>> 0;
    return mixMulberry32(cursor);
  }

  function int(maxExclusive: number): number {
    requireOpen();
    if (!Number.isInteger(maxExclusive) || maxExclusive < 1 || maxExclusive > WORD_RANGE) {
      throw new RangeError("Random integer bound must be an integer from 1 to 2**32.");
    }

    // Reject the incomplete final bucket so every remainder has equal weight.
    const limit = WORD_RANGE - (WORD_RANGE % maxExclusive);
    let value: number;
    do value = word(); while (value >= limit);
    return value % maxExclusive;
  }

  const random: GameRandom = Object.freeze({
    next: () => word() / WORD_RANGE,
    int,
    shuffle<T>(items: readonly T[]): T[] {
      requireOpen();
      const result = Array.from(items);
      for (let i = result.length - 1; i > 0; i--) {
        const j = int(i + 1);
        [result[i], result[j]] = [result[j], result[i]];
      }
      return result;
    },
  });

  return {
    random,
    get cursor() { return cursor; },
    close() { open = false; },
  };
}

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return typeof (value as PromiseLike<T> | null | undefined)?.then === "function";
}

/** Close the capability at callback exit, before yielding for a synchronous result. */
export async function runWithRandom<T>(
  cursor: number, run: (random: GameRandom) => T | PromiseLike<T>,
): Promise<{ value: T; cursor: number }> {
  const scope = createGameRandom(cursor);
  try {
    const result = run(scope.random);
    const value = isPromiseLike<T>(result) ? await result : result;
    return { value, cursor: scope.cursor };
  } finally {
    scope.close();
  }
}
