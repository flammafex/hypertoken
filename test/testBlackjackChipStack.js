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

import {
  CHIP_DENOMINATIONS,
  addChip,
  chipStackTotal,
  clearChipStack,
  parseChipDenomination,
  undoChip,
} from '../examples/blackjack/chip-stack.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  assert(actual === expected, `${message}: expected ${expected}, got ${actual}`);
}

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`✓ ${name}`);
  } catch (error) {
    failed++;
    console.error(`✗ ${name}`);
    console.error(`  ${error instanceof Error ? error.message : String(error)}`);
  }
}

test('accepts every advertised chip denomination and clear currency variants', () => {
  assertEqual(CHIP_DENOMINATIONS.length, 6, 'denomination count');
  assertEqual(parseChipDenomination('$5'), 5, '$5');
  assertEqual(parseChipDenomination('25'), 25, '25');
  assertEqual(parseChipDenomination('$1,000'), 1000, '$1,000');
  assertEqual(parseChipDenomination('5,000'), 5000, '5,000');
});

test('rejects values that are not chip denominations', () => {
  for (const value of ['$10', '50', '100.00', 'chips', 0, 12.5, null]) {
    assertEqual(parseChipDenomination(value), null, `invalid value ${String(value)}`);
  }
});

test('appends chips in order and computes the total', () => {
  let stack = [];
  stack = addChip(stack, '$5');
  stack = addChip(stack, 100);
  stack = addChip(stack, '$1,000');
  assert(JSON.stringify(stack) === JSON.stringify([5, 100, 1000]), 'stack order');
  assertEqual(chipStackTotal(stack), 1105, 'stack total');
});

test('undo removes only the most recently placed chip', () => {
  const stack = [5, 25, 500];
  const undone = undoChip(stack);
  assert(JSON.stringify(undone) === JSON.stringify([5, 25]), 'LIFO undo');
  assert(JSON.stringify(stack) === JSON.stringify([5, 25, 500]), 'undo does not mutate input');
});

test('undo on an empty stack is harmless', () => {
  assertEqual(undoChip([]).length, 0, 'empty undo');
});

test('clear returns an empty uncommitted stack', () => {
  assertEqual(clearChipStack([5, 25, 100]).length, 0, 'clear');
  assertEqual(chipStackTotal(clearChipStack()), 0, 'cleared total');
});

console.log(`\nBlackjack chip-stack tests: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
