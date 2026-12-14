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

import type { GameMove } from "./GameDefinition.js";
import { isUint32 } from "./GameRandom.js";
import { isPlainObject } from "./gameData.js";

const RECORD_FORMAT = "hypertoken.game-record";
// Version 2 pins the mulberry32-v1 stream and canonical JSON FNV-1a fingerprints.
const RECORD_VERSION = 2;

type RecordObject = { readonly [key: string]: GameRecordValue };

/** Plain JSON data used by the portable record format. */
export type GameRecordValue = null | boolean | number | string | readonly GameRecordValue[] | RecordObject;

export interface GameDecision<Moves> {
  readonly player: string;
  readonly move: Readonly<GameMove<Moves>>;
}

export interface GameReplayCheckpoint {
  readonly position: string;
  readonly cursor: number;
  readonly observations?: string;
}

export interface RecordedGameDecision<Moves> extends GameDecision<Moves> {
  readonly after: GameReplayCheckpoint;
  readonly appliedRules: readonly string[];
}

export interface GameRecordHeader {
  readonly format: typeof RECORD_FORMAT;
  readonly version: typeof RECORD_VERSION;
  readonly gameId: string;
  readonly gameVersion: number;
  readonly seed: number;
  readonly options?: GameRecordValue;
  readonly initial: GameReplayCheckpoint;
}

/** Host-only setup inputs and the accepted decisions in submission order. */
export interface GameRecord<Moves> extends GameRecordHeader {
  readonly decisions: readonly RecordedGameDecision<Moves>[];
}

/** Keep arbitrary JSON in portable text, outside Automerge's map and scalar encoding. */
export type StoredGameRecord = { readonly header: string; readonly decisions: string[] };

export type GameReplayComponent = "position" | "random" | "observations" | "rules";

/** An accepted step (or setup) no longer matches the recorded semantics. */
export class GameReplayDivergenceError extends Error {
  constructor(readonly decisionIndex: number | null, readonly component: GameReplayComponent) {
    const step = decisionIndex === null ? "setup" : `decision ${decisionIndex}`;
    super(`Replay diverged at ${step} (${component}).`);
    this.name = "GameReplayDivergenceError";
  }
}

function canonicalJSON(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (!isPlainObject(value)) throw new TypeError("Replay fingerprints require plain JSON data.");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonicalJSON(object[key])}`).join(",")}}`;
}

/** Semantic fingerprint, not a signature or a tamper-evidence mechanism. */
export function gameFingerprint(value: unknown): string {
  let hash = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(canonicalJSON(value))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, "0");
}

export function assertReplayCheckpoint(
  expected: GameReplayCheckpoint, actual: GameReplayCheckpoint, decisionIndex: number | null,
): void {
  if (expected.position !== actual.position) throw new GameReplayDivergenceError(decisionIndex, "position");
  if (expected.cursor !== actual.cursor) throw new GameReplayDivergenceError(decisionIndex, "random");
  if (expected.observations !== actual.observations) {
    throw new GameReplayDivergenceError(decisionIndex, "observations");
  }
}

function dataProperty(object: object, key: PropertyKey, label: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (!descriptor?.enumerable || !Object.hasOwn(descriptor, "value")) {
    throw new TypeError(`${label} must contain only JSON data properties.`);
  }
  return descriptor.value;
}

function copyData(value: unknown, label: string, parents = new Set<object>()): GameRecordValue {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value === 0 ? 0 : value;
  if (!value || typeof value !== "object" || parents.has(value)) {
    throw new TypeError(`${label} must contain only acyclic JSON data.`);
  }
  parents.add(value);
  try {
    if (Array.isArray(value)) {
      if (Reflect.ownKeys(value).length !== value.length + 1) {
        throw new TypeError(`${label} must contain only dense arrays without extra properties.`);
      }
      const items: GameRecordValue[] = [];
      for (let i = 0; i < value.length; i++) {
        items.push(copyData(dataProperty(value, i, label), label, parents));
      }
      return Object.freeze(items);
    }
    if (!isPlainObject(value)) throw new TypeError(`${label} must contain only plain JSON objects.`);
    const fields: [string, GameRecordValue][] = [];
    for (const key of Reflect.ownKeys(value)) {
      if (typeof key !== "string") throw new TypeError(`${label} must contain only string keys.`);
      fields.push([key, copyData(dataProperty(value, key, label), label, parents)]);
    }
    return Object.freeze(Object.fromEntries(fields));
  } finally {
    parents.delete(value);
  }
}

export function copyRecordOptions(options: unknown): GameRecordValue | undefined {
  return options === undefined ? undefined : copyData(options, "Recorded setup options");
}

export function recordHeader(
  gameId: string, gameVersion: number, seed: number, options: GameRecordValue | undefined, initial: GameReplayCheckpoint,
): GameRecordHeader {
  return Object.freeze({
    format: RECORD_FORMAT, version: RECORD_VERSION, gameId, gameVersion, seed: seed >>> 0, initial,
    ...(options === undefined ? {} : { options }),
  });
}

function isRecordObject(value: GameRecordValue | undefined): value is RecordObject {
  return value !== undefined && value !== null && typeof value === "object" && !Array.isArray(value);
}

const RECORD_KEYS = new Set(["format", "version", "gameId", "gameVersion", "seed", "options", "initial", "decisions"]);
const DECISION_KEYS = new Set(["player", "move", "after", "appliedRules"]);
const CHECKPOINT_KEYS = new Set(["position", "cursor", "observations"]);

function isFingerprint(value: GameRecordValue | undefined): boolean {
  return typeof value === "string" && /^[a-f0-9]{16}$/.test(value);
}

function isCheckpoint(value: GameRecordValue | undefined): boolean {
  return isRecordObject(value) && Object.keys(value).every(key => CHECKPOINT_KEYS.has(key)) &&
    isFingerprint(value.position) && isUint32(value.cursor) &&
    (value.observations === undefined || isFingerprint(value.observations));
}

export function parseGameRecord<Moves>(input: unknown, gameId: string, gameVersion: number): GameRecord<Moves> {
  const data = copyData(input, "Replay record");
  if (!isRecordObject(data) || Object.keys(data).some(key => !RECORD_KEYS.has(key))) {
    throw new TypeError("Invalid game record.");
  }
  if (data.format !== RECORD_FORMAT || data.version !== RECORD_VERSION) {
    throw new TypeError("Unsupported game record format or version.");
  }
  if (data.gameId !== gameId || data.gameVersion !== gameVersion) {
    throw new TypeError(`Incompatible game record: expected ${gameId} version ${gameVersion}.`);
  }
  if (!isUint32(data.seed) || !Array.isArray(data.decisions)) {
    throw new TypeError("Invalid game record seed or decisions.");
  }
  if (!isCheckpoint(data.initial)) throw new TypeError("Invalid game record setup checkpoint.");
  for (const [index, decision] of data.decisions.entries()) {
    if (!isRecordObject(decision) || Object.keys(decision).some(key => !DECISION_KEYS.has(key)) ||
        typeof decision.player !== "string" || !decision.player.trim() ||
        !isRecordObject(decision.move) || typeof decision.move.type !== "string" || !decision.move.type.trim() ||
        !isCheckpoint(decision.after) || !Array.isArray(decision.appliedRules) ||
        !decision.appliedRules.every(rule => typeof rule === "string" && rule.trim())) {
      throw new TypeError(`Invalid game record decision ${index}.`);
    }
  }
  // The declared move name, payload and legality are checked by the definition during play.
  return data as unknown as GameRecord<Moves>;
}
