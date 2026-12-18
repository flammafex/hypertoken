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

import type { ImmutableString } from "@automerge/automerge";
import type { GameMove } from "./GameDefinition.js";
import { isUint32 } from "./GameRandom.js";
import { isPlainObject, snapshot } from "./gameData.js";

const RECORD_FORMAT = "hypertoken.game-record";
// Version 2 pins the mulberry32-v1 stream and canonical JSON FNV-1a fingerprints.
const RECORD_VERSION = 2;

type RecordObject = { readonly [key: string]: GameRecordValue };

/** Plain JSON data used by the portable record format. */
export type GameRecordValue = null | boolean | number | string | readonly GameRecordValue[] | RecordObject;

export interface GameDecision<Moves> {
  readonly player: string;
  readonly move: GameMove<Moves>;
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

/** Each entry is one immutable JSON value, outside Automerge's map and text encoding. */
export type StoredGameRecord = { readonly header: ImmutableString; readonly decisions: ImmutableString[] };

export type GameReplayComponent = "position" | "random" | "observations" | "rules";

/** An accepted step (or setup) no longer matches the recorded semantics. */
export class GameReplayDivergenceError extends Error {
  constructor(readonly decisionIndex: number | null, readonly component: GameReplayComponent) {
    const step = decisionIndex === null ? "setup" : `decision ${decisionIndex}`;
    super(`Replay diverged at ${step} (${component}).`);
    this.name = "GameReplayDivergenceError";
  }
}

/** Sorted-key JSON, so equal game data always produces the same text. */
export function canonicalJSON(value: unknown): string {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (!isPlainObject(value)) throw new TypeError("Replay fingerprints require plain JSON data.");
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonicalJSON(object[key])}`).join(",")}}`;
}

const utf8 = new TextEncoder();

/** FNV-1a of canonical JSON bytes. A semantic fingerprint, not a signature. */
export function gameFingerprint(json: string): string {
  const bytes = utf8.encode(json);
  let high = 0xcbf29ce4;
  let low = 0x84222325;
  for (let i = 0; i < bytes.length; i++) {
    // Multiply by 2^40 + 435 modulo 2^64, in two 32-bit words. The
    // unsigned low product is below 2^41, so its carry is exact.
    const word = (low ^ bytes[i]) >>> 0;
    const product = word * 435;
    high = (Math.imul(high, 435) + (word << 8) + Math.floor(product / 0x100000000)) >>> 0;
    low = product >>> 0;
  }
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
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

export function copySetupOptions(options: unknown): GameRecordValue | undefined {
  return options === undefined ? undefined : snapshot(options, { label: "Game setup options" }) as GameRecordValue;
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
  const data = snapshot(input, { label: "Replay record" }) as GameRecordValue;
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
