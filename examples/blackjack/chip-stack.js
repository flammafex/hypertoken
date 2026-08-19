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

export const CHIP_DENOMINATIONS = Object.freeze([5, 25, 100, 500, 1000, 5000]);

function formatAmount(amount) {
  return `$${amount.toLocaleString('en-US')}`;
}

/**
 * Parse a chip denomination. Currency symbols and thousands separators are
 * accepted, but arbitrary amounts are not.
 *
 * @param {string|number} input
 * @returns {number|null}
 */
export function parseChipDenomination(input) {
  if (typeof input === 'number') {
    return CHIP_DENOMINATIONS.includes(input) ? input : null;
  }

  if (typeof input !== 'string') return null;

  const normalized = input.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+$/.test(normalized)) return null;

  const amount = Number(normalized);
  return CHIP_DENOMINATIONS.includes(amount) ? amount : null;
}

/**
 * Append a denomination without mutating the existing local stack.
 *
 * @param {number[]} stack
 * @param {string|number} denomination
 * @returns {number[]}
 */
export function addChip(stack, denomination) {
  const amount = parseChipDenomination(denomination);
  if (amount === null) {
    throw new Error('Invalid chip denomination. Choose one of $5, $25, $100, $500, $1,000, or $5,000.');
  }
  return [...stack, amount];
}

/**
 * Remove only the last chip, leaving an empty stack unchanged.
 *
 * @param {number[]} stack
 * @returns {number[]}
 */
export function undoChip(stack) {
  return stack.length === 0 ? [] : stack.slice(0, -1);
}

/**
 * Clear all uncommitted chips.
 *
 * @returns {number[]}
 */
export function clearChipStack() {
  return [];
}

/**
 * @param {number[]} stack
 * @returns {number}
 */
export function chipStackTotal(stack) {
  return stack.reduce((total, amount) => total + amount, 0);
}

/**
 * Format the ordered stack and its total for terminal display.
 *
 * @param {number[]} stack
 * @returns {string}
 */
export function formatChipStack(stack) {
  const total = chipStackTotal(stack);
  if (stack.length === 0) {
    return `Chip stack: empty | Total: ${formatAmount(total)}`;
  }

  const breakdown = CHIP_DENOMINATIONS
    .map((denomination) => ({
      denomination,
      count: stack.filter((amount) => amount === denomination).length,
    }))
    .filter(({ count }) => count > 0)
    .map(({ denomination, count }) => `${formatAmount(denomination)} × ${count}`)
    .join(', ');

  return `Chip stack: ${stack.map(formatAmount).join(' + ')} | Breakdown: ${breakdown} | Total: ${formatAmount(total)}`;
}
