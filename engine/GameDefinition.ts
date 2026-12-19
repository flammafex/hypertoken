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

import { ImmutableString, isImmutableString } from "@automerge/automerge";
import { Chronicle } from "../core/Chronicle.js";
import { ORDERING_VERSION } from "../core/order.js";
import type { StorageAdapter } from "../core/StorageAdapter.js";
import { clone } from "../core/serialize.js";
import type { HyperTokenState } from "../core/types.js";
import { DispatchError, Engine } from "./Engine.js";
import { episodeEngines, EpisodeSession } from "./EpisodeSession.js";
import { initialGameLoop } from "./GameLoop.js";
import { createGameRandom, GAME_RANDOM_ALGORITHM, generateGameSeed, isUint32, runWithRandom, type GameRandom } from "./GameRandom.js";
import {
  assertReplayCheckpoint, canonicalJSON, copySetupOptions, gameFingerprint, parseGameRecord, recordHeader,
  type GameRecord, type GameReplayCheckpoint, type RecordedGameDecision, type StoredGameRecord,
} from "./GameRecord.js";
import { compileReplay, type GameReplayDebugger } from "./GameReplay.js";
import { compileObservations, type GameStatus, type ObservationDefinition, type PlayerObservation } from "./PlayerObservation.js";
import { bindPlayer, type PlayerSession } from "./PlayerSession.js";
import type { ActionHandler } from "./actions.js";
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
  /** Synchronously register fresh policies and observers after each Engine has its position. */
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
interface BoundEpisode<State, Moves, View> extends EpisodeHost<State, Moves>, PlayerAccess<View, Moves> {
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

type GameDefinitionTag = {
  readonly id: string;
  readonly version: number;
  /** The cursor is stored with the position, so a merge cannot split them. */
  readonly random: { readonly algorithm: typeof GAME_RANDOM_ALGORITHM; readonly seed: number };
};

const RECORDED_COMMIT_SOURCE = "game:recordedCommit";

// Compaction must preserve content. Compare stored JSON text by value.
function documentContent(value: unknown): unknown {
  if (isImmutableString(value)) return { immutable: value.val };
  if (Array.isArray(value)) return value.map(documentContent);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).map(key => [key, documentContent((value as Record<string, unknown>)[key])]));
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

/** Compile a game once. Each create() runs setup against a fresh Engine. */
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
  type Position = { readonly state: DeepReadonly<State>; readonly cursor: number; readonly seed: number };

  function observe(current: Position, player: string, disclose: boolean): PlayerObservation<View, Moves> {
    if (!project) throw new Error(`Game ${id} does not define player observations.`);
    const observation = project.observe(current, player, disclose);
    if (!observation) throw new MoveRejection("INVALID_PLAYER", "Unknown player.");
    return observation;
  }

  // Pass detached, frozen state with ordered keys when computing observations.
  // A callback must see the same map order before and after Chronicle materializes it.
  function checkpoint(current: Position, json = canonicalJSON(current.state)): GameReplayCheckpoint {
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

  // Status checks, seat projections and move validation often read the same
  // revision. A change, load or merge that alters content produces a new
  // document object, so each revision is parsed once into a frozen copy.
  const positions = new WeakMap<HyperTokenState, Position>();

  function currentPosition(engine: Engine): Position {
    const { session } = engine;
    return session instanceof EpisodeSession ? session.position : readPosition(session.state);
  }

  function parsePosition(game: unknown, seed: number): Position {
    let stored: unknown;
    try {
      stored = isImmutableString(game) ? JSON.parse(game.val) : undefined;
    } catch {
      // Reported below.
    }
    const { cursor, position: value } = (isPlainObject(stored) ? stored : {}) as { cursor?: unknown; position?: unknown };
    if (!isPlainObject(value) || Object.keys(stored as object).length !== 2) {
      throw new TypeError("Game document is missing a valid position.");
    }
    if (!isUint32(cursor)) throw new TypeError("Incompatible game document: invalid random cursor.");
    const state = snapshot<State>(value as State, { source: "document", orderedKeys: project !== undefined });
    return { state, cursor, seed };
  }

  // The document is authoritative, including for adapter saves which have no
  // snapshot envelope. Check it again if a host replaces a live Engine's state.
  function readPosition(doc: HyperTokenState) {
    const tag = doc.gameDefinition as { id?: unknown; version?: unknown; random?: unknown } | undefined;
    if (!isPlainObject(tag) || tag?.id !== id || tag.version !== version) {
      throw new Error(`Incompatible game document: expected ${id} version ${version}.`);
    }
    const random = tag.random as { algorithm?: unknown; seed?: unknown } | undefined;
    if (!isPlainObject(random) || random?.algorithm !== GAME_RANDOM_ALGORITHM || !isUint32(random.seed)) {
      throw new TypeError("Incompatible game document: missing or invalid random state.");
    }
    let committed = positions.get(doc);
    if (!committed || committed.seed !== random.seed) {
      committed = parsePosition(doc.game, random.seed);
      positions.set(doc, committed);
    }
    return committed;
  }

  function remember(doc: HyperTokenState, stored: ImmutableString, current: Position) {
    // A synchronous change listener may already have read this revision or
    // replaced the document. Never publish a staged position over either one.
    const game = doc.game;
    if (!positions.has(doc) && isImmutableString(game) && game.val === stored.val) {
      positions.set(doc, current);
    }
  }

  // The position and random cursor are one immutable JSON value. Replacing it
  // is a single document operation, however much of the game changed.
  function storedPosition(json: string, cursor: number): ImmutableString {
    return new ImmutableString(`{"cursor":${cursor},"position":${json}}`);
  }

  // Checkpoint exactly the position bytes we are about to write. Keep the
  // encoded value only through the commit, not in the revision cache.
  function preparePosition(position: Position, recording: boolean, memory: boolean) {
    if (memory) {
      return { position, stored: undefined, checkpoint: recording ? checkpoint(position) : undefined };
    }
    const json = canonicalJSON(position.state);
    return {
      position,
      stored: storedPosition(json, position.cursor),
      checkpoint: recording ? checkpoint(position, json) : undefined,
    };
  }
  type PreparedPosition = ReturnType<typeof preparePosition>;

  function readRecord(doc: HyperTokenState): GameRecord<Moves> {
    const stored = doc.gameRecord as StoredGameRecord;
    if (!isPlainObject(stored) || !isImmutableString(stored.header) || !Array.isArray(stored.decisions) ||
        Object.keys(stored).length !== 2) {
      throw new TypeError("Invalid stored game record.");
    }
    const header = JSON.parse(stored.header.val);
    if (!isPlainObject(header) || Object.hasOwn(header, "decisions")) {
      throw new TypeError("Invalid stored game record header.");
    }
    const decisions = Array.from(stored.decisions, (entry, index) => {
      if (!isImmutableString(entry)) throw new TypeError(`Invalid stored game record decision ${index}.`);
      return JSON.parse(entry.val);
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
            if (sameGameData(documentContent(recording.tip), documentContent(doc))) {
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
    next: PreparedPosition;
    decision?: RecordedGameDecision<Moves>;
  };
  const commitPosition: ActionHandler = (engine, commit?: PositionCommit) => {
    if (commit?.guard !== commitGuard) throw new Error("game:commitPosition is an internal action.");
    requireOpen(engine);
    const { session } = engine;
    // A separate host action or sync may have advanced the document during an await.
    if (session.state !== commit.before) {
      throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
    }
    if (session instanceof EpisodeSession) {
      session.commit(commit.next.position, commit.decision);
      return;
    }
    const next = commit.next.stored;
    if (!next) throw new Error("Missing document position.");
    const recording = commit.decision && activeRecording(engine);
    if (recording) recording.armed = true;
    const current = commit.before.game;
    try {
      session.change("game:commitPosition", doc => {
        // An unchanged position and cursor add no operation to the document.
        if (!isImmutableString(current) || current.val !== next.val) doc.game = next;
        if (recording && commit.decision) {
          (doc.gameRecord as StoredGameRecord).decisions.push(new ImmutableString(JSON.stringify(commit.decision)));
        }
      }, recording ? RECORDED_COMMIT_SOURCE : undefined);
      remember(session.state, next, commit.next.position);
    } finally {
      if (recording) {
        recording.armed = false;
        if (recording.tip !== session.state) recording.invalidated = true;
      }
    }
  };

  // Dispatch owns the command snapshot and the lock through post-commit publication.
  type PlayCommand = { readonly player: string; readonly move: GameMove<Moves> };
  const play: ActionHandler = async (engine, { player, move }: PlayCommand, context) => {
    if (typeof player !== "string" || !player.trim()) throw new MoveRejection("INVALID_PLAYER", "Player is required.");
    const before = engine.session.state;
    const start = currentPosition(engine);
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
    if (engine.session.state !== before) {
      throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
    }
    const { session } = engine;
    const memory = session instanceof EpisodeSession;
    const recording = memory ? session.recording : activeRecording(engine) !== undefined;
    const settled = preparePosition({ state: result.state, cursor: result.cursor, seed: start.seed }, recording, memory);
    const decision: RecordedGameDecision<Moves> | undefined = settled.checkpoint && {
      player,
      move,
      after: settled.checkpoint,
      appliedRules: result.appliedRules,
    };
    await context!.mutate("game:commitPosition", {
      guard: commitGuard,
      before,
      next: settled,
      decision,
    } satisfies PositionCommit);
    return Object.freeze({ status: "accepted", appliedRules: Object.freeze(result.appliedRules) });
  };

  // Writes the initial position, or lets the host replace the current one.
  // Omit the cursor to keep the current one. A recording match stops recording.
  const initializing = new WeakMap<Engine, PreparedPosition>();
  type PositionWrite = { readonly value?: unknown; readonly cursor?: unknown };
  const setPosition: ActionHandler = (engine, { value, cursor }: PositionWrite = {}) => {
    requireOpen(engine);
    if (!isPlainObject(value)) throw new TypeError("game:setPosition requires a plain position object.");
    const next = cursor === undefined ? readPosition(engine.session.state).cursor : cursor;
    if (!isUint32(next)) throw new TypeError("game:setPosition requires a uint32 random cursor.");
    // Only create() holds this Engine until the first dispatch completes.
    // Never trust a host-supplied value on the strength of Object.isFrozen.
    const initial = initializing.get(engine);
    if (initial) initializing.delete(engine);
    if (engine.session instanceof EpisodeSession) {
      if (!initial) throw new Error("Cannot replace an episode position.");
      engine.session.commit(initial.position);
      return;
    }
    const stored = initial?.stored ?? storedPosition(canonicalJSON(position<State>(value as State)), next);
    engine.session.change("game:setPosition", doc => { doc.game = stored; });
    if (initial) remember(engine.session.state, stored, initial.position);
  };

  const localActions = { "game:play": play, "game:commitPosition": commitPosition, "game:setPosition": setPosition };

  function requireOpen(engine: Engine) {
    if (engine.isClosed) throw new Error("Match is closed.");
  }

  function requireSettled(engine: Engine) {
    requireOpen(engine);
    if (!engine.isIdle) {
      throw new Error("Cannot capture, compact or close a match while actions or rules are in flight.");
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

  function bind(engine: Engine, fresh?: PreparedPosition): BoundMatch<State, Moves, View> {
    const doc = engine.session.state;
    const current = readPosition(doc);
    if (doc.gameRecord !== undefined) {
      const record = readRecord(doc);
      if (record.seed !== current.seed) throw new TypeError("Game record seed does not match the document.");
      const index = record.decisions.length - 1;
      // Only reuse setup's checkpoint if we matched its exact committed bytes.
      const actual = fresh?.position === current && fresh.checkpoint ? fresh.checkpoint : checkpoint(current);
      assertReplayCheckpoint(
        record.decisions[index]?.after ?? record.initial,
        actual,
        index < 0 ? null : index,
      );
      if (engine.session.state !== doc) throw new Error("The document changed while verifying the game record.");
      trackRecording(engine, doc);
    }
    synchronous(install?.(engine), "Game install");
    requireOpen(engine);
    const host = bindEpisode(engine, recordings.has(engine), () => {
      requireRecording(engine);
      return readRecord(engine.session.state);
    });
    // Preserve the live state/seed getters when adding document capabilities.
    return Object.assign(host, {
      engine,
      fork() {
        requireCapture(engine);
        return reconstruct(engine.fork());
      },
      snapshot() {
        requireCapture(engine);
        return { gameId: id, version, engine: snapshot(engine.snapshot(), { mutable: true, label: "Game snapshot" }) };
      },
      async persist(storage: StorageAdapter, name?: string, description?: string) {
        requireCapture(engine);
        await engine.useStorage(storage).persist(name, description);
      },
      compact() {
        requireCapture(engine);
        engine.compact();
      },
    });
  }

  function bindEpisode(
    engine: Engine, recording: boolean, exportRecord: () => GameRecord<Moves>,
  ): BoundEpisode<State, Moves, View> {
    function submit(player: string, move: GameMove<Moves>): Promise<MoveOutcome> {
      return engine.dispatch("game:play", { player, move });
    }

    function observationPosition() {
      requireOpen(engine);
      return currentPosition(engine);
    }

    function readObservation(player: string) {
      return observe(observationPosition(), player, true);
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

    const host: BoundEpisode<State, Moves, View> = {
      get recording() { return recording; },
      exportRecord,
      get seed() { return observationPosition().seed; },
      get state() {
        return clone(observationPosition().state) as State;
      },
      status() {
        if (!project) throw new Error(`Game ${id} does not define player observations.`);
        return project.status(observationPosition());
      },
      observe: readObservation,
      forPlayer(player) {
        observe(observationPosition(), player, false);
        return bindPlayer(player, readObservation, playChecked);
      },
      async play(player, move) {
        await submit(player, move);
      },
      playChecked,
      whenIdle: () => engine.whenIdle(),
      async close() {
        if (engine.isClosed) return;
        requireSettled(engine);
        await engine.shutdown();
      },
    };
    episodeEngines.set(host, engine);
    return host;
  }

  // Preserve the original load, verification or installation error even if a
  // partially installed transport fails to disconnect.
  function discard(engine: Engine) {
    return engine.shutdown().catch(err => { engine.emit("engine:error", { payload: { err } }); });
  }

  // Fork and restore are synchronous. Shutdown releases resources before returning.
  function reconstruct(engine: Engine, saved?: DeepReadonly<IEngineSnapshot>) {
    try {
      if (saved) engine.restore(saved);
      return bind(engine);
    } catch (error) {
      void discard(engine);
      throw error;
    }
  }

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
    const gameDefinition: GameDefinitionTag = {
      id, version, random: { algorithm: GAME_RANDOM_ALGORITHM, seed },
    };
    const state = position(initial, true);
    const start = preparePosition({ state, cursor: scope.cursor, seed }, record === true, backend === "memory");
    const header = start.checkpoint && recordHeader(id, version, seed, inputs, start.checkpoint);
    const defaults = { zoneOrderingVersion: ORDERING_VERSION, gameLoop: initialGameLoop() };
    const session = backend === "memory"
      ? new EpisodeSession<Position, Moves>(defaults, header)
      : new Chronicle({
        gameDefinition,
        ...(header && { gameRecord: { header: new ImmutableString(JSON.stringify(header)), decisions: [] } }),
        ...defaults,
      });
    const engine = new Engine({ session, localActions });
    try {
      initializing.set(engine, start);
      await engine.dispatch("game:setPosition", { value: state, cursor: scope.cursor });
      if (session instanceof EpisodeSession) {
        engine.on("engine:shutdown", () => session.release());
        return bindEpisode(engine, session.recording, () => {
          requireSettled(engine);
          return parseGameRecord<Moves>(session.record(), id, version);
        });
      }
      return bind(engine, start);
    } catch (error) {
      await discard(engine);
      throw error;
    }
  }

  return Object.freeze({
    id,
    version,
    create,
    ...compileReplay(id, version, create, requireRecording),
    restore(saved: DeepReadonly<GameSnapshot>): BoundMatch<State, Moves, View> {
      const input = snapshot(saved, { label: "Game snapshot" });
      if (input?.gameId !== id || input.version !== version) {
        throw new Error(`Incompatible game snapshot: expected ${id} version ${version}.`);
      }
      const data = input.engine;
      if (typeof data?.crdt !== "string" || !data.crdt || !Array.isArray(data.history) ||
          data.history.some(action => typeof action?.type !== "string" || !action.type)) {
        throw new TypeError("Invalid game snapshot.");
      }
      return reconstruct(new Engine({ localActions }), data);
    },
    async resume(storage: StorageAdapter, name?: string): Promise<BoundMatch<State, Moves, View> | null> {
      const engine = new Engine({ localActions });
      try {
        if (await engine.useStorage(storage).resume(name)) return bind(engine);
      } catch (error) {
        await discard(engine);
        throw error;
      }
      await engine.shutdown();
      return null;
    },
  }) as CompiledGame<State, DeclaredMoves<Moves>, Options, View>;
}
