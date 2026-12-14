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

import { Chronicle } from "../core/Chronicle.js";
import type { StorageAdapter } from "../core/StorageAdapter.js";
import { clone } from "../core/serialize.js";
import type { HyperTokenState } from "../core/types.js";
import { DispatchError, Engine } from "./Engine.js";
import { createGameRandom, GAME_RANDOM_ALGORITHM, generateGameSeed, isUint32, type GameRandom } from "./GameRandom.js";
import {
  assertReplayCheckpoint, copyRecordOptions, gameFingerprint, GameReplayDivergenceError, parseGameRecord, recordHeader,
  type GameRecord, type GameRecordHeader, type GameReplayCheckpoint, type RecordedGameDecision,
} from "./GameRecord.js";
import { compileObservations, type ObservationDefinition, type PlayerObservation } from "./PlayerObservation.js";
import { bindPlayer, type PlayerSession } from "./PlayerSession.js";
import type { ActionHandler } from "./actions.js";
import { isPlainObject, sameGameData, snapshot, synchronous } from "./gameData.js";
import { reconcileValue, type JsonValue } from "./stateReconciliation.js";
import type { IEngineSnapshot } from "./types.js";

type MaybePromise<T> = T | PromiseLike<T>;

export interface GameCreateOptions {
  /** An unsigned 32-bit seed. Omit to generate a fresh seed. */
  readonly seed?: number;
  /** Retain accepted decisions in the match document for host-only replay export. */
  readonly record?: boolean;
}

export interface GameSetupContext {
  readonly random: GameRandom;
}

export interface MoveValidationContext<State> {
  readonly state: Readonly<State>;
  readonly player: string;
  /** Stop this move with an ILLEGAL_MOVE rejection, including during rule resolution. */
  readonly reject: (message: string) => never;
}

export interface MoveContext<State> extends MoveValidationContext<State> {
  readonly random: GameRandom;
}

export interface MoveDefinition<State, Payload> {
  /** If supplied, must return true before apply runs. */
  readonly validate?: (context: MoveValidationContext<State>, payload: Payload) => MaybePromise<boolean>;
  /** Return the complete next position, using only the supplied inputs. */
  readonly apply: (context: MoveContext<State>, payload: Payload) => MaybePromise<State>;
}

type MoveName<Moves> = Extract<keyof Moves, string>;

/** A command for one of the declared move names. Use void for a move without a payload. */
export type GameMove<Moves> = {
  [Name in MoveName<Moves>]: undefined extends Moves[Name]
    ? { type: Name; payload?: Moves[Name] }
    : { type: Name; payload: Moves[Name] };
}[MoveName<Moves>];

export interface GameRule<State, Moves> {
  readonly name: string;
  /** Return a new position to fire the rule, or undefined to skip it. */
  readonly resolve: (
    context: MoveContext<State> & { readonly move: GameMove<Moves> },
  ) => MaybePromise<State | undefined>;
}

/** State is a plain JSON object; Moves maps move names to their payload types. */
export interface GameDefinition<State extends object, Moves extends object, Options = void, View extends object = object> {
  readonly id: string;
  /** Increase when previously saved positions are no longer compatible. Defaults to 1. */
  readonly version?: number;
  readonly setup: (options: Options, context: GameSetupContext) => State;
  readonly moves: { readonly [Name in keyof Moves]: MoveDefinition<State, Moves[Name]> };
  /** Required consequences, in priority order. Rechecked from the start after each change. */
  readonly rules?: readonly GameRule<State, Moves>[];
  /** Opt in to player views and a finite menu of permitted moves for each active player. */
  readonly observations?: ObservationDefinition<State, Moves, View>;
  /** Synchronously register fresh policies and observers after each Engine has its position. */
  readonly install?: (engine: Engine) => void;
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
  | { status: "accepted"; appliedRules: readonly string[] }
  | { status: "rejected"; code: MoveRejectionCode; message: string }
  | { status: "failed"; message: string; stateMayHaveChanged: boolean };

export interface GameInstance<State, Moves, View extends object = object> {
  readonly engine: Engine;
  /** Original match seed, available only on the host match. */
  readonly seed: number;
  /** Detached full game state for the host, not a player-specific view. */
  readonly state: State;
  /** Read one player's detached observation. Requires a projection and a known player. */
  observe(player: string): PlayerObservation<View, Moves>;
  /** Grant access to one seat's current observations and moves. */
  forPlayer(player: string): PlayerSession<View, Moves>;
  /** Resolves after the game:play dispatch. Invalid moves reject before the state write. */
  play(player: string, move: GameMove<Moves>): Promise<void>;
  /** Same dispatch as play(), with a structured result instead of a rejected promise. */
  playChecked(player: string, move: GameMove<Moves>): Promise<MoveOutcome>;
  /** Start an independent line of play with a fresh local action log. */
  fork(): GameInstance<State, Moves, View>;
  /** Capture the document and local action history for game.restore(). */
  snapshot(): GameSnapshot;
  /** Capture the seed, setup options and accepted decisions of a settled, recorded match. */
  exportRecord(): GameRecord<Moves>;
  /** Attach storage and save the document for game.resume(). */
  persist(storage: StorageAdapter, name?: string, description?: string): Promise<void>;
}

class MoveRejection extends Error {
  constructor(readonly code: MoveRejectionCode, message: string) {
    super(message);
  }
}

function reject(message: string): never {
  throw new MoveRejection("ILLEGAL_MOVE", message);
}

function position<State extends object>(state: State, orderedKeys = false): State {
  if (!isPlainObject(state) || ("toJSON" in state && typeof state.toJSON === "function")) {
    throw new TypeError("Game setup, moves and rules must return a plain state object.");
  }
  return snapshot(state, orderedKeys);
}

function stateWrite(state: object) {
  return { key: "game", value: state, replace: true };
}

type GameRandomPosition = {
  readonly algorithm: typeof GAME_RANDOM_ALGORITHM;
  readonly seed: number;
  cursor: number;
};

type GameDefinitionTag = {
  readonly id: string;
  readonly version: number;
  readonly random: GameRandomPosition;
};

/** Keep arbitrary JSON in portable text, outside Automerge's map and scalar encoding. */
type StoredGameRecord = { readonly header: string; readonly decisions: string[] };
const RECORDED_COMMIT_SOURCE = "game:recordedCommit";

function isPromiseLike<T>(value: unknown): value is PromiseLike<T> {
  return typeof (value as PromiseLike<T> | null | undefined)?.then === "function";
}

async function runWithRandom<T>(
  cursor: number, run: (random: GameRandom) => MaybePromise<T>,
): Promise<{ value: T; cursor: number }> {
  const scope = createGameRandom(cursor);
  try {
    const result = run(scope.random);
    // Do not yield for synchronous callbacks: their capability closes on return.
    const value = isPromiseLike<T>(result) ? await result : result;
    return { value, cursor: scope.cursor };
  } finally {
    scope.close();
  }
}

const MAX_RULE_STEPS = 64;

async function settle<State extends object, Moves>(
  rules: readonly GameRule<State, Moves>[], state: State, cursor: number, player: string, move: GameMove<Moves>,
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
    state = position(next.value);
    cursor = next.cursor;
    appliedRules.push(name);
    index = 0;
  }
  return { state, cursor, appliedRules };
}

/** Compile a game once. Each create() runs setup against a fresh Engine. */
export function defineGame<State extends object, Moves extends object, Options = void, View extends object = object>(
  definition: GameDefinition<State, Moves, Options, View>,
) {
  const { id, version = 1, setup, moves: table, install } = definition;
  if (typeof id !== "string" || !id.trim()) throw new TypeError("Game id is required.");
  if (!Number.isSafeInteger(version) || version < 1) throw new TypeError("Game version must be a positive integer.");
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
  const orderedObservationKeys = project !== undefined;

  function observe(state: Readonly<State>, player: string): PlayerObservation<View, Moves> {
    if (!project) throw new Error(`Game ${id} does not define player observations.`);
    const observation = project.observe(state, player);
    if (!observation) throw new MoveRejection("INVALID_PLAYER", "Unknown player.");
    return observation;
  }

  // Pass detached, frozen state with ordered keys when computing observations.
  // A callback must see the same map order before and after Chronicle materializes it.
  function checkpoint(state: Readonly<State>, cursor: number): GameReplayCheckpoint {
    const position = gameFingerprint(state);
    return project
      ? { position, cursor, observations: gameFingerprint(project.all(state)) }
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

  // The document is authoritative, including for adapter saves which have no
  // snapshot envelope. Check it again if a host replaces a live Engine's state.
  function readPosition(doc: HyperTokenState) {
    const { gameDefinition, game } = doc;
    const tag = gameDefinition as { id?: unknown; version?: unknown; random?: unknown } | undefined;
    if (!isPlainObject(tag) || tag?.id !== id || tag.version !== version) {
      throw new Error(`Incompatible game document: expected ${id} version ${version}.`);
    }
    const random = tag.random as { [Key in keyof GameRandomPosition]?: unknown } | undefined;
    if (!isPlainObject(random) || random?.algorithm !== GAME_RANDOM_ALGORITHM ||
        !isUint32(random.seed) || !isUint32(random.cursor)) {
      throw new TypeError("Incompatible game document: missing or invalid random state.");
    }
    if (!isPlainObject(game)) throw new TypeError("Game document is missing a valid position.");
    return { state: game as State, seed: random.seed, cursor: random.cursor };
  }

  function readRecord(doc: HyperTokenState): GameRecord<Moves> {
    const stored = doc.gameRecord as StoredGameRecord;
    if (!isPlainObject(stored) || typeof stored.header !== "string" || !Array.isArray(stored.decisions) ||
        Object.keys(stored).length !== 2) {
      throw new TypeError("Invalid stored game record.");
    }
    const header = JSON.parse(stored.header);
    if (!isPlainObject(header) || Object.hasOwn(header, "decisions")) {
      throw new TypeError("Invalid stored game record header.");
    }
    const decisions = Array.from(stored.decisions, (entry, index) => {
      if (typeof entry !== "string") throw new TypeError(`Invalid stored game record decision ${index}.`);
      return JSON.parse(entry);
    });
    return parseGameRecord<Moves>({ ...header, decisions }, id, version);
  }

  type Recording = {
    tip: HyperTokenState;
    armed: boolean;
    invalidated: boolean;
  };
  const recordings = new WeakMap<Engine, Recording>();

  function activeRecording(engine: Engine): Recording | undefined {
    const recording = recordings.get(engine);
    return recording && !recording.invalidated && recording.tip === engine.session.state ? recording : undefined;
  }

  function trackRecording(engine: Engine, tip: HyperTokenState) {
    const recording = { tip, armed: false, invalidated: false };
    const { session } = engine;
    recordings.set(engine, recording);
    session.on("state:changed", ({ payload: { doc, source } }: {
      payload: { doc: HyperTokenState; source: string };
    }) => {
      if (recording.invalidated) return;
      // The Engine can relay before this listener runs. A reentrant host write
      // must not be mistaken for our commit, even while the guard is armed.
      if (doc === session.state && doc !== recording.tip) {
        if (recording.armed && source === RECORDED_COMMIT_SOURCE) {
          recording.armed = false;
          recording.tip = doc;
          return;
        }
        if (!recording.armed && source === "epoch") {
          try {
            if (sameGameData(snapshot(recording.tip), snapshot(doc))) {
              recording.tip = doc;
              return;
            }
          } catch {
            // If the epoch cannot be verified, invalidate the journal.
          }
        }
      }
      if (doc !== recording.tip || doc !== session.state) recording.invalidated = true;
    });
  }

  const commitGuard = Symbol("game:commitPosition");
  type PositionCommit = {
    guard: typeof commitGuard;
    before: HyperTokenState;
    previous: State;
    next: State;
    previousCursor: number;
    cursor: number;
    decision?: RecordedGameDecision<Moves>;
  };
  const commitPosition: ActionHandler = (engine, commit?: PositionCommit) => {
    if (commit?.guard !== commitGuard) throw new Error("game:commitPosition is an internal action.");
    const { session } = engine;
    // A separate host action or sync may have advanced the document during an await.
    if (session.state !== commit.before) {
      throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
    }
    const recording = commit.decision && activeRecording(engine);
    if (recording) recording.armed = true;
    try {
      session.change("game:commitPosition", doc => {
        reconcileValue(() => doc as { game: JsonValue }, "game", commit.previous as JsonValue, commit.next as JsonValue);
        if (commit.cursor !== commit.previousCursor) {
          (doc.gameDefinition as GameDefinitionTag).random.cursor = commit.cursor;
        }
        if (recording && commit.decision) {
          (doc.gameRecord as StoredGameRecord).decisions.push(JSON.stringify(commit.decision));
        }
      }, recording ? RECORDED_COMMIT_SOURCE : undefined);
    } finally {
      if (recording) {
        recording.armed = false;
        if (recording.tip !== session.state) recording.invalidated = true;
      }
    }
  };

  // The same handler serves separate matches and forks. Lock only the Engine
  // whose position is being resolved, including low-level game:play calls.
  const resolving = new WeakSet<Engine>();
  type PlayCommand = { readonly player: string; readonly move: GameMove<Moves> };
  const play: ActionHandler = async (engine, { player, move: submitted }: PlayCommand, context) => {
    if (resolving.has(engine)) throw new MoveRejection("BUSY", "A move is already resolving.");
    if (typeof player !== "string" || !player.trim()) throw new MoveRejection("INVALID_PLAYER", "Player is required.");
    resolving.add(engine);
    try {
      const before = engine.session.state;
      const move = submitted && snapshot(submitted);
      const start = readPosition(before);
      const input = Object.freeze({ state: snapshot(start.state, orderedObservationKeys), player, reject });
      // Check current membership before distinguishing declared and unknown moves.
      const observation = project && observe(input.state, player);
      const handler = moves.get(move?.type);
      if (!handler) throw new MoveRejection("UNKNOWN_MOVE", `Unknown move for ${id}: ${move?.type}`);
      const { validate, apply } = handler;
      if (observation && !observation.legalMoves.some(choice => sameGameData(choice, move))) {
        reject(`Illegal move for ${id}: ${move.type}`);
      }
      const payload = move.payload as Payload;
      if (validate) {
        const valid = await validate(input, payload);
        if (typeof valid !== "boolean") throw new TypeError("Move validation must return a boolean.");
        if (!valid) reject(`Illegal move for ${id}: ${move.type}`);
      }
      const next = await runWithRandom(start.cursor, random => apply(Object.freeze({ ...input, random }), payload));
      const result = await settle(rules, position(next.value), next.cursor, player, move);
      if (engine.session.state !== before) {
        throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
      }
      const decision: RecordedGameDecision<Moves> | undefined = activeRecording(engine) && {
        player,
        move,
        after: checkpoint(orderedObservationKeys ? snapshot(result.state, true) : result.state, result.cursor),
        appliedRules: [...result.appliedRules],
      };
      await context!.mutate("game:commitPosition", {
        guard: commitGuard,
        before,
        previous: input.state,
        next: result.state,
        previousCursor: start.cursor,
        cursor: result.cursor,
        decision,
      } satisfies PositionCommit);
      return Object.freeze({ status: "accepted", appliedRules: Object.freeze(result.appliedRules) });
    } finally {
      resolving.delete(engine);
    }
  };

  const localActions = { "game:play": play, "game:commitPosition": commitPosition };

  function requireSettled(engine: Engine) {
    if (resolving.has(engine) || engine.isDispatching || (engine.ruleEngine && !engine.ruleEngine.isIdle)) {
      throw new Error("Cannot capture a match while actions or rules are in flight.");
    }
  }

  function requireRecording(engine: Engine): StoredGameRecord {
    const recording = recordings.get(engine);
    if (!recording) throw new Error("This match is not recording.");
    requireSettled(engine);
    if (recording.invalidated) {
      throw new Error("Game record was invalidated by a document change outside game:play.");
    }
    // The Engine can relay an epoch before the journal listener verifies it.
    if (recording.tip !== engine.session.state) {
      throw new Error("Cannot capture a match while a document change is being published.");
    }
    return engine.session.state.gameRecord as StoredGameRecord;
  }

  function requireCapture(engine: Engine) {
    if (recordings.has(engine)) {
      requireRecording(engine);
    } else {
      requireSettled(engine);
      readPosition(engine.session.state);
    }
  }

  function bind(engine: Engine, freshCheckpoint?: GameReplayCheckpoint): GameInstance<State, Moves, View> {
    const doc = engine.session.state;
    const current = readPosition(doc);
    if (doc.gameRecord !== undefined) {
      const record = readRecord(doc);
      if (record.seed !== current.seed) throw new TypeError("Game record seed does not match the document.");
      const index = record.decisions.length - 1;
      const state = snapshot(current.state, orderedObservationKeys && freshCheckpoint === undefined);
      // Creation already projected this position. Verify the stored state and
      // cursor without running the observation callbacks a second time.
      const actual = freshCheckpoint
        ? { ...freshCheckpoint, position: gameFingerprint(state), cursor: current.cursor }
        : checkpoint(state, current.cursor);
      assertReplayCheckpoint(
        record.decisions[index]?.after ?? record.initial,
        actual,
        index < 0 ? null : index,
      );
      if (engine.session.state !== doc) throw new Error("The document changed while verifying the game record.");
      trackRecording(engine, doc);
    }
    synchronous(install?.(engine), "Game install");

    function submit(player: string, move: GameMove<Moves>): Promise<MoveOutcome> {
      return engine.dispatch("game:play", snapshot({ player, move }));
    }

    function readObservation(player: string) {
      return observe(snapshot(readPosition(engine.session.state).state, orderedObservationKeys), player);
    }

    async function playChecked(player: string, move: GameMove<Moves>): Promise<MoveOutcome> {
      try {
        return await submit(player, move);
      } catch (err) {
        const cause = err instanceof DispatchError ? err.cause : err;
        if (cause instanceof MoveRejection) {
          return { status: "rejected", code: cause.code, message: cause.message };
        }
        return {
          status: "failed",
          message: err instanceof Error ? err.message : String(err),
          stateMayHaveChanged: err instanceof DispatchError && err.stateMayHaveChanged,
        };
      }
    }

    return {
      engine,
      get seed() { return readPosition(engine.session.state).seed; },
      get state() { return clone(readPosition(engine.session.state).state); },
      observe: readObservation,
      forPlayer(player) {
        return bindPlayer(player, readObservation, playChecked);
      },
      async play(player, move) {
        await submit(player, move);
      },
      playChecked,
      fork() {
        requireCapture(engine);
        return bind(engine.fork());
      },
      snapshot() {
        requireCapture(engine);
        return { gameId: id, version, engine: clone(engine.snapshot()) };
      },
      exportRecord() {
        requireRecording(engine);
        return readRecord(engine.session.state);
      },
      async persist(storage, name, description) {
        requireCapture(engine);
        await engine.useStorage(storage).persist(name, description);
      },
    };
  }

  async function create(
    options: Options, { seed: suppliedSeed, record }: GameCreateOptions = {},
  ): Promise<GameInstance<State, Moves, View>> {
    const seed = suppliedSeed === undefined ? generateGameSeed() : suppliedSeed;
    if (!isUint32(seed)) throw new TypeError("Game seed must be an unsigned 32-bit integer (uint32).");
    const recordedOptions = record === true ? copyRecordOptions(options) : undefined;
    const setupOptions = record === true
      ? (recordedOptions === undefined ? undefined : clone(recordedOptions)) as Options
      : options;
    const scope = createGameRandom(seed);
    let initial: State;
    try {
      initial = synchronous(setup(setupOptions, Object.freeze({ random: scope.random })), "Game setup");
    } finally {
      scope.close();
    }
    const gameDefinition: GameDefinitionTag = {
      id, version, random: { algorithm: GAME_RANDOM_ALGORITHM, seed, cursor: scope.cursor },
    };
    const state = position(initial, record === true && orderedObservationKeys);
    const initialCheckpoint = record === true ? checkpoint(state, scope.cursor) : undefined;
    const gameRecord: StoredGameRecord | undefined = initialCheckpoint ? {
      header: JSON.stringify(recordHeader(id, version, seed, recordedOptions, initialCheckpoint)),
      decisions: [],
    } : undefined;
    const session = new Chronicle({ gameDefinition, ...(gameRecord && { gameRecord }) });
    const engine = new Engine({ session, localActions });
    await engine.dispatch("game:setState", stateWrite(state));
    return bind(engine, initialCheckpoint);
  }

  function requireReplayProgress(engine: Engine, decisionCount: number): StoredGameRecord {
    const stored = requireRecording(engine);
    if (stored.decisions.length !== decisionCount) {
      throw new Error("Unexpected additional decisions during replay.");
    }
    return stored;
  }

  return Object.freeze({
    id,
    version,
    create,
    async replay(record: unknown): Promise<GameInstance<State, Moves, View>> {
      const parsed = parseGameRecord<Moves>(record, id, version);
      const match = await create(parsed.options as Options, { seed: parsed.seed, record: true });
      const header: GameRecordHeader = JSON.parse(requireReplayProgress(match.engine, 0).header);
      assertReplayCheckpoint(parsed.initial, header.initial, null);
      for (const [index, { player, move, after, appliedRules }] of parsed.decisions.entries()) {
        // playChecked snapshots the submitted move; it never mutates the record.
        const outcome = await match.playChecked(player, move as GameMove<Moves>);
        if (outcome.status === "rejected") {
          throw new Error(`Replay decision ${index} rejected (${outcome.code}): ${outcome.message}`);
        }
        if (outcome.status === "failed") {
          throw new Error(`Replay decision ${index} failed: ${outcome.message}`);
        }
        let actual: RecordedGameDecision<Moves>;
        try {
          const stored = requireReplayProgress(match.engine, index + 1);
          actual = JSON.parse(stored.decisions[index]);
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          throw new Error(`Replay decision ${index} failed: ${message}`, { cause: err });
        }
        assertReplayCheckpoint(after, actual.after, index);
        if (!sameGameData(appliedRules, actual.appliedRules)) throw new GameReplayDivergenceError(index, "rules");
      }
      return match;
    },
    restore(saved: GameSnapshot): GameInstance<State, Moves, View> {
      if (saved?.gameId !== id || saved.version !== version) {
        throw new Error(`Incompatible game snapshot: expected ${id} version ${version}.`);
      }
      const data = saved.engine;
      if (typeof data?.crdt !== "string" || !data.crdt || !Array.isArray(data.history) ||
          data.history.some(action => typeof action?.type !== "string" || !action.type)) {
        throw new TypeError("Invalid game snapshot.");
      }
      return bind(new Engine({ localActions }).restore(clone(data)));
    },
    async resume(storage: StorageAdapter, name?: string): Promise<GameInstance<State, Moves, View> | null> {
      const engine = new Engine({ localActions }).useStorage(storage);
      return await engine.resume(name) ? bind(engine) : null;
    },
  });
}
