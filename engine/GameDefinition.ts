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

import type { StorageAdapter } from "../core/StorageAdapter.js";
import { clone } from "../core/serialize.js";
import type { Engine } from "./Engine.js";
import { documentGame } from "./DocumentGame.js";
import { episodeBinder, memoryEpisode, requireCurrent, type Play, type Position } from "./GameRuntime.js";
import { createGameRandom, generateGameSeed, isUint32, runWithRandom, type GameRandom } from "./GameRandom.js";
import {
  canonicalJSON, copySetupOptions, gameFingerprint, recordHeader, type GameRecord, type GameReplayCheckpoint,
} from "./GameRecord.js";
import { compileReplay, type GameReplayDebugger } from "./GameReplay.js";
import { compileObservations, type GameStatus, type ObservationDefinition, type PlayerObservation } from "./PlayerObservation.js";
import type { PlayerSession } from "./PlayerSession.js";
import {
  detached, isPlainObject, MoveRejection, sameGameData, snapshot, synchronous, type DeepReadonly, type Synchronous,
} from "./gameData.js";
import type { IEngineSnapshot } from "./types.js";

type MaybePromise<T> = T | PromiseLike<T>;

export type GameBackend = "document" | "memory";

export interface GameCreateOptions {
  /** Use memory for disposable episodes without document operations or install hooks. */
  readonly backend?: GameBackend;
  /** An unsigned 32-bit seed. Omit to generate a fresh seed. */
  readonly seed?: number;
  /** Retain accepted decisions for host-only replay export. */
  readonly record?: boolean;
}

type DocumentOptions = GameCreateOptions & { backend?: "document" };

export interface GameSetupContext {
  readonly random: GameRandom;
  /** Host-only input for deterministic initial layouts with an existing seed mapping. */
  readonly seed: number;
}

export interface MoveValidationContext<State> {
  readonly state: DeepReadonly<State>;
  readonly player: string;
  /** Stop this move with an ILLEGAL_MOVE rejection, including during rule resolution. */
  readonly reject: (message: string) => never;
}

export interface MoveContext<State> extends MoveValidationContext<State> {
  readonly random: GameRandom;
}

export interface MoveDefinition<State, Payload> {
  /** If supplied, must return true before apply runs. */
  readonly validate?: (context: MoveValidationContext<State>, payload: Payload | DeepReadonly<Payload>) => MaybePromise<boolean>;
  /** Return the complete next position, using only the supplied inputs. */
  readonly apply: (context: MoveContext<State>, payload: Payload | DeepReadonly<Payload>) => MaybePromise<DeepReadonly<State>>;
}

type MoveName<Moves> = Extract<keyof Moves, string>;

// When an apply handler omits its payload parameter, inference produces unknown.
// Normalize it to the same type used by explicitly declared payload-free moves.
type DeclaredMoves<Moves> = { [Name in keyof Moves]: unknown extends Moves[Name] ? void : Moves[Name] };

/** A command for one of the declared move names. Use void for a move without a payload. */
export type GameMove<Moves> = {
  [Name in MoveName<Moves>]: undefined extends Moves[Name]
    ? { readonly type: Name; readonly payload?: DeepReadonly<Exclude<DeclaredMoves<Moves>[Name], void>> }
    : { readonly type: Name; readonly payload: DeepReadonly<Moves[Name]> };
}[MoveName<Moves>];

export interface GameRule<State, Moves> {
  readonly name: string;
  /** Return a new position to fire the rule, or undefined to skip it. */
  readonly resolve: (
    context: MoveContext<State> & { readonly move: GameMove<Moves> },
  ) => MaybePromise<DeepReadonly<State> | undefined>;
}

/** State is a plain JSON object; Moves maps move names to their payload types. */
export type GameDefinition<State extends object, Moves extends object, Options = void, View extends object = never> = {
  readonly id: string;
  /** Increase when previously saved positions are no longer compatible. Defaults to 1. */
  readonly version?: number;
  readonly setup: (options: Options, context: GameSetupContext) => Synchronous<State>;
  readonly moves: { readonly [Name in keyof Moves]: MoveDefinition<State, Moves[Name]> };
  /** Required consequences, in priority order. Rechecked from the start after each change. */
  readonly rules?: readonly GameRule<State, Moves>[];
  /** Synchronously register fresh observers after each Engine has its position. */
  readonly install?: (engine: Engine) => void | undefined;
} & (
  | { readonly observations: ObservationDefinition<State, Moves, View> }
  | ([View] extends [never] ? { readonly observations?: undefined } : never)
);

/** Executable definition. Replay runs setup again and verifies the recorded decisions. */
export interface CompiledGame<State, Moves, Options = void, View extends object = never> {
  readonly id: string;
  readonly version: number;
  create(options: Options, config: DocumentOptions & { record: true }): Promise<GameInstance<State, Moves, View, true>>;
  create(options: Options, config?: DocumentOptions & { record?: false }): Promise<GameInstance<State, Moves, View, false>>;
  create(options: Options, config?: DocumentOptions): Promise<GameInstance<State, Moves, View>>;
  create(options: Options, config: GameCreateOptions & { record: true }): Promise<GameEpisode<State, Moves, View, true>>;
  create(options: Options, config: GameCreateOptions & { record?: false }): Promise<GameEpisode<State, Moves, View, false>>;
  create(options: Options, config: GameCreateOptions): Promise<GameEpisode<State, Moves, View>>;
  restore(saved: DeepReadonly<GameSnapshot>): GameInstance<State, Moves, View>;
  resume(storage: StorageAdapter, name?: string): Promise<GameInstance<State, Moves, View> | null>;
  replay(input: unknown): Promise<GameInstance<State, Moves, View, true>>;
  debugReplay(input: unknown): Promise<GameReplayDebugger<State, Moves, View>>;
}

/** A detached Engine snapshot, tagged with the definition needed to run it. */
export interface GameSnapshot {
  readonly gameId: string;
  readonly version: number;
  readonly engine: IEngineSnapshot;
}

export type MoveRejectionCode =
  | "INVALID_PLAYER"
  | "UNKNOWN_MOVE"
  | "ILLEGAL_MOVE"
  | "BUSY"
  | "STALE_POSITION";

export type MoveOutcome =
  | { readonly status: "accepted"; readonly appliedRules: readonly string[] }
  | { status: "rejected"; code: MoveRejectionCode; message: string }
  | { status: "failed"; message: string; stateMayHaveChanged: boolean };

export interface GameObservations<View, Moves> {
  /** Host schedule or outcome, including actors hidden by privateTurns. */
  status(): GameStatus;
  /** Read one known player's detached observation. */
  observe(player: string): PlayerObservation<View, Moves>;
}

interface PlayerAccess<View, Moves> extends GameObservations<View, Moves> {
  /** Grant access to one seat's current observations and moves. */
  forPlayer(player: string): PlayerSession<View, Moves>;
}

interface EpisodeHost<State, Moves> {
  /** Original match seed, available only on the host match. */
  readonly seed: number;
  /** Detached full game state for the host, not a player-specific view. */
  readonly state: State;
  /** Resolves after the game:play dispatch. Invalid moves reject before the state write. */
  play(player: string, move: GameMove<Moves>): Promise<void>;
  /** Same dispatch as play(), with a structured result instead of a rejected promise. */
  playChecked(player: string, move: GameMove<Moves>): Promise<MoveOutcome>;
  /** Wait for the current dispatch and any attached post-commit rule cascade. */
  whenIdle(): Promise<void>;
  /** Release this settled match once. Independent forks remain playable. */
  close(): Promise<void>;
}

interface DocumentHost {
  readonly engine: Engine;
  /** Capture the document and local action history for game.restore(). */
  snapshot(): GameSnapshot;
  /** Attach storage and save the document for game.resume(). */
  persist(storage: StorageAdapter, name?: string, description?: string): Promise<void>;
  /** Discard local document history at a settled boundary, preserving the position and record. */
  compact(): void;
}

/** Common host capabilities, including the complete surface of a memory episode. */
export type GameEpisode<State, Moves, View extends object = never, Recorded extends boolean = boolean> =
  EpisodeHost<State, Moves> &
  ([View] extends [never] ? {} : PlayerAccess<View, Moves>) &
  (Recorded extends true ? {
    readonly recording: true;
    exportRecord(): GameRecord<Moves>;
  } : {
    readonly recording: false;
  });

/** A restored or resumed match can be narrowed with `if (match.recording)`. */
export type GameInstance<State, Moves, View extends object = never, Recorded extends boolean = boolean> =
  DocumentHost & (Recorded extends boolean ? GameEpisode<State, Moves, View, Recorded> & {
    fork(): GameInstance<State, Moves, View, Recorded>;
  } : never);

// JavaScript callers still get explicit diagnostics on unsupported operations.
// The public CompiledGame type exposes only the capabilities selected by the host.
export interface BoundEpisode<State, Moves, View> extends EpisodeHost<State, Moves>, PlayerAccess<View, Moves> {
  readonly recording: boolean;
  exportRecord(): GameRecord<Moves>;
}

export interface BoundMatch<State, Moves, View> extends BoundEpisode<State, Moves, View>, DocumentHost {
  fork(): BoundMatch<State, Moves, View>;
}

function reject(message: string): never {
  throw new MoveRejection("ILLEGAL_MOVE", message);
}

function position<State extends object>(state: State | DeepReadonly<State>, orderedKeys = false): DeepReadonly<State> {
  if (!isPlainObject(state)) {
    throw new TypeError("Game setup, moves and rules must return a plain state object.");
  }
  return snapshot<State>(state, { source: "position", orderedKeys, label: "Game position" });
}

const MAX_RULE_STEPS = 64;

async function settle<State extends object, Moves>(
  rules: readonly GameRule<State, Moves>[], state: DeepReadonly<State>, cursor: number, player: string, move: GameMove<Moves>,
) {
  const appliedRules: string[] = [];
  let index = 0;
  while (index < rules.length) {
    const { name, resolve } = rules[index++];
    const next = await runWithRandom(cursor, random => resolve(Object.freeze({ state, player, move, reject, random })));
    if (next.value === undefined) continue;
    if (appliedRules.length === MAX_RULE_STEPS) {
      throw new Error(`Game rules did not settle after ${MAX_RULE_STEPS} steps (next: ${name}).`);
    }
    state = position<State>(next.value);
    cursor = next.cursor;
    appliedRules.push(name);
    index = 0;
  }
  // Rules see the preceding callback's property order. Only the final
  // position needs the same order as a round trip through the document.
  return { state: rules.length ? detached(state, true) : state, cursor, appliedRules };
}

/** Compile the decision and projection functions once for both stores. */
export function defineGame<State extends object, Moves extends object, Options = void, View extends object = never>(
  definition: GameDefinition<State, Moves, Options, View>,
): CompiledGame<State, DeclaredMoves<Moves>, Options, View> {
  const { id, version = 1, setup, moves: table, install } = definition;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Game id is required.");
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Game version must be a positive integer.");
  snapshot({ id, version }, { source: "position", label: "Game identity" });
  if (typeof setup !== "function") throw new TypeError("Game setup is required.");
  if (install !== undefined && typeof install !== "function") throw new TypeError("Game install must be a function.");
  if (!table || typeof table !== "object" || Array.isArray(table)) throw new TypeError("Game moves are required.");

  // Capture the functions, not the caller's mutable table or a particular match.
  type Payload = Moves[MoveName<Moves>];
  const moves = new Map<string, MoveDefinition<State, Payload>>();
  for (const name of Object.keys(table) as MoveName<Moves>[]) {
    const move = table[name];
    if (!name.trim() || typeof move !== "object" || typeof move?.apply !== "function" ||
        (move.validate !== undefined && typeof move.validate !== "function")) {
      throw new TypeError(`Invalid move definition: ${name}`);
    }
    moves.set(name, { validate: move.validate, apply: move.apply });
  }

  const project = definition.observations === undefined
    ? undefined
    : compileObservations(definition.observations, type => moves.has(type));

  function observe(current: Position<State>, player: string, disclose: boolean): PlayerObservation<View, Moves> {
    if (!project) throw new Error(`Game ${id} does not define player observations.`);
    const observation = project.observe(current, player, disclose);
    if (!observation) throw new MoveRejection("INVALID_PLAYER", "Unknown player.");
    return observation;
  }

  function checkpoint(current: Position<State>, json = canonicalJSON(current.state)): GameReplayCheckpoint {
    const { cursor } = current;
    const position = gameFingerprint(json);
    return project
      ? { position, cursor, observations: gameFingerprint(canonicalJSON(project.all(current))) }
      : { position, cursor };
  }

  const names = new Set<string>();
  const rules = (definition.rules ?? []).map(({ name, resolve }) => {
    if (typeof name !== "string" || !name.trim() || names.has(name) || typeof resolve !== "function") {
      throw new TypeError(`Invalid or duplicate game rule: ${name}`);
    }
    names.add(name);
    return { name, resolve };
  });

  const play: Play<State, Moves> = async (store, { player, move }, commit) => {
    if (typeof player !== "string" || !player.trim()) throw new MoveRejection("INVALID_PLAYER", "Player is required.");
    const before = store.identity;
    const start = store.read();
    const { state } = start;
    const input = Object.freeze({ state, player, reject });
    // Check current membership before distinguishing declared and unknown moves.
    const observation = project && observe(start, player, false);
    const handler = moves.get(move?.type);
    if (!handler) throw new MoveRejection("UNKNOWN_MOVE", `Unknown move for ${id}: ${move?.type}`);
    const { validate, apply } = handler;
    if (observation && !observation.legalMoves.some(choice => sameGameData(choice, move))) {
      reject(`Illegal move for ${id}: ${move.type}`);
    }
    const payload = move.payload as DeepReadonly<Payload>;
    if (validate) {
      const valid = await validate(input, payload);
      if (typeof valid !== "boolean") throw new TypeError("Move validation must return a boolean.");
      if (!valid) reject(`Illegal move for ${id}: ${move.type}`);
    }
    const next = await runWithRandom(start.cursor, random => apply(Object.freeze({ ...input, random }), payload));
    const result = await settle(rules, position<State>(next.value, !rules.length), next.cursor, player, move);
    requireCurrent(store.identity, before);
    const settled = { state: result.state, cursor: result.cursor, seed: start.seed };
    const appliedRules = Object.freeze(result.appliedRules);
    await commit({
      before, next: settled,
      decision: json => ({ player, move, after: checkpoint(settled, json), appliedRules }),
    });
    return Object.freeze({ status: "accepted", appliedRules });
  };

  const bindEpisode = episodeBinder<State, Moves, View>(current => {
    if (!project) throw new Error(`Game ${id} does not define player observations.`);
    return project.status(current);
  }, observe);
  const document = documentGame({ id, version, orderedKeys: !!project, install, checkpoint, play, bindEpisode });

  function create(options: Options, config?: DocumentOptions): Promise<BoundMatch<State, Moves, View>>;
  function create(options: Options, config: GameCreateOptions): Promise<BoundEpisode<State, Moves, View>>;
  async function create(
    options: Options, { seed: suppliedSeed, record, backend = "document" }: GameCreateOptions = {},
  ): Promise<BoundEpisode<State, Moves, View>> {
    if (backend !== "memory" && backend !== "document") throw new TypeError("Unknown game backend.");
    if (record !== undefined && typeof record !== "boolean") throw new TypeError("Game record must be a boolean.");
    if (backend === "memory" && install) throw new Error("Game install requires a document-backed match.");
    const seed = suppliedSeed === undefined ? generateGameSeed() : suppliedSeed;
    if (!isUint32(seed)) throw new TypeError("Game seed must be an unsigned 32-bit integer (uint32).");
    const inputs = record === true ? copySetupOptions(options) : undefined;
    const setupOptions = options === undefined ? options : inputs === undefined
      ? snapshot(options, { mutable: true, label: "Game setup options" })
      : clone(inputs) as Options;
    const scope = createGameRandom(seed);
    let initial: State;
    try {
      initial = synchronous(setup(setupOptions, Object.freeze({ random: scope.random, seed })), "Game setup");
    } finally {
      scope.close();
    }
    const state = position(initial, true);
    const start = { state, cursor: scope.cursor, seed };
    const json = backend === "document" || record ? canonicalJSON(state) : undefined;
    const header = record ? recordHeader(id, version, seed, inputs, checkpoint(start, json)) : undefined;
    return backend === "memory"
      ? memoryEpisode(start, header, play, bindEpisode)
      : document.create(start, header, json!);
  }

  return Object.freeze({
    id, version, create,
    ...compileReplay(id, version, create, document.requireRecording),
    restore: document.restore,
    resume: document.resume,
  }) as CompiledGame<State, DeclaredMoves<Moves>, Options, View>;
}
