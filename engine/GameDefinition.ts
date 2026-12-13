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
import { DispatchError, Engine } from "./Engine.js";
import { compileObservations, type ObservationDefinition, type PlayerObservation } from "./PlayerObservation.js";
import { bindPlayer, type PlayerSession } from "./PlayerSession.js";
import type { ActionHandler } from "./actions.js";
import { isPlainObject, sameGameData, snapshot, synchronous } from "./gameData.js";
import type { IEngineSnapshot } from "./types.js";

type MaybePromise<T> = T | PromiseLike<T>;

export interface MoveContext<State> {
  readonly state: Readonly<State>;
  readonly player: string;
  /** Stop this move with an ILLEGAL_MOVE rejection, including during rule resolution. */
  readonly reject: (message: string) => never;
}

export interface MoveDefinition<State, Payload> {
  /** If supplied, must return true before apply runs. */
  readonly validate?: (context: MoveContext<State>, payload: Payload) => MaybePromise<boolean>;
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
  readonly setup: (options: Options) => State;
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

function position<State extends object>(state: State): State {
  if (!isPlainObject(state) || ("toJSON" in state && typeof state.toJSON === "function")) {
    throw new TypeError("Game setup, moves and rules must return a plain state object.");
  }
  return snapshot(state);
}

function stateWrite(state: object) {
  return { key: "game", value: state, replace: true };
}

const MAX_RULE_STEPS = 64;

async function settle<State extends object, Moves>(
  rules: readonly GameRule<State, Moves>[], state: State, player: string, move: GameMove<Moves>,
) {
  const appliedRules: string[] = [];
  let index = 0;
  while (index < rules.length) {
    const { name, resolve } = rules[index++];
    const next = await resolve(Object.freeze({ state, player, move, reject }));
    if (next === undefined) continue;
    if (appliedRules.length === MAX_RULE_STEPS) {
      throw new Error(`Game rules did not settle after ${MAX_RULE_STEPS} steps (next: ${name}).`);
    }
    state = position(next);
    appliedRules.push(name);
    index = 0;
  }
  return { state, appliedRules };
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

  function observe(state: Readonly<State>, player: string): PlayerObservation<View, Moves> {
    if (!project) throw new Error(`Game ${id} does not define player observations.`);
    const observation = project(state, player);
    if (!observation) throw new MoveRejection("INVALID_PLAYER", "Unknown player.");
    return observation;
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
  function readPosition(engine: Engine): State {
    const { gameDefinition, game } = engine.session.state;
    const tag = gameDefinition as { id?: unknown; version?: unknown } | undefined;
    if (tag?.id !== id || tag.version !== version) {
      throw new Error(`Incompatible game document: expected ${id} version ${version}.`);
    }
    if (!isPlainObject(game)) throw new TypeError("Game document is missing a valid position.");
    return game as State;
  }

  // The same handler serves separate matches and forks. Lock only the Engine
  // whose position is being resolved, including low-level game:play calls.
  const resolving = new WeakSet<Engine>();
  type Decision = { player: string; move: GameMove<Moves> };
  const play: ActionHandler = async (engine, { player, move: submitted }: Decision, context) => {
    if (resolving.has(engine)) throw new MoveRejection("BUSY", "A move is already resolving.");
    if (typeof player !== "string" || !player.trim()) throw new MoveRejection("INVALID_PLAYER", "Player is required.");
    resolving.add(engine);
    try {
      const before = engine.session.state;
      const move = submitted && snapshot(submitted);
      const input = Object.freeze({ state: snapshot(readPosition(engine)), player, reject });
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
      const next = position(await apply(input, payload));
      const result = await settle(rules, next, player, move);
      // A separate host action or sync may have advanced the document during an await.
      if (engine.session.state !== before) {
        throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
      }
      await context!.mutate("game:setState", stateWrite(result.state));
      return Object.freeze({ status: "accepted", appliedRules: Object.freeze(result.appliedRules) });
    } finally {
      resolving.delete(engine);
    }
  };

  const localActions = { "game:play": play };

  function bind(engine: Engine): GameInstance<State, Moves, View> {
    readPosition(engine);
    synchronous(install?.(engine), "Game install");

    function requireSettled() {
      if (engine.isDispatching || (engine.ruleEngine && !engine.ruleEngine.isIdle)) {
        throw new Error("Cannot capture a match while actions or rules are in flight.");
      }
      readPosition(engine);
    }

    function submit(player: string, move: GameMove<Moves>): Promise<MoveOutcome> {
      return engine.dispatch("game:play", snapshot({ player, move }));
    }

    function readObservation(player: string) {
      return observe(snapshot(readPosition(engine)), player);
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
      get state() { return clone(readPosition(engine)); },
      observe: readObservation,
      forPlayer(player) {
        return bindPlayer(player, readObservation, playChecked);
      },
      async play(player, move) {
        await submit(player, move);
      },
      playChecked,
      fork() {
        requireSettled();
        return bind(engine.fork());
      },
      snapshot() {
        requireSettled();
        return { gameId: id, version, engine: clone(engine.snapshot()) };
      },
      async persist(storage, name, description) {
        requireSettled();
        await engine.useStorage(storage).persist(name, description);
      },
    };
  }

  return Object.freeze({
    id,
    version,
    async create(options: Options): Promise<GameInstance<State, Moves, View>> {
      const session = new Chronicle({ gameDefinition: { id, version } });
      const engine = new Engine({ session, localActions });
      await engine.dispatch("game:setState", stateWrite(position(setup(options))));
      return bind(engine);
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
