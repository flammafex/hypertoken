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
 * core/random.ts
 */

export const MULBERRY32_INCREMENT = 0x6D2B79F5;

/** The output word for an already-advanced Mulberry32 state. */
export function mixMulberry32(state: number): number {
  let t = state | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return (t ^ (t >>> 14)) >>> 0;
}

/** Seedable PRNG (Mulberry32) for deterministic shuffles. */
export function mulberry32(seed: number): () => number {
  return () => mixMulberry32(seed += MULBERRY32_INCREMENT) / 0x1_0000_0000;
}

/** Fisher–Yates shuffle (optionally using a seed). */
export function shuffleArray<T>(arr: T[], seed?: number | null): T[] {
  // Define specific type for the random function
  const rand: () => number = seed != null ? mulberry32(seed >>> 0) : Math.random;
  
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
