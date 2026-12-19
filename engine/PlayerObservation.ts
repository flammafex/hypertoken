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
import { dataProperty, detached, isPlainObject, snapshot, synchronous, type DeepReadonly, type Synchronous } from "./gameData.js";

/** Turn or result information. Multiple players can act or win; no winners means a draw. */
export type GameStatus =
  | { readonly phase: "playing"; readonly activePlayers: readonly string[] }
  | { readonly phase: "finished"; readonly winners: readonly string[] };

export interface PlayerObservation<View, Moves> {
  readonly player: string;
  readonly view: DeepReadonly<View>;
  readonly status: GameStatus;
  readonly legalMoves: readonly GameMove<Moves>[];
}

/** Host-only priority order. Eligibility alone doesn't guarantee a decision. */
export function firstPlayable<Frame>(
  activePlayers: readonly string[],
  read: (player: string) => Frame,
  hasChoice: (frame: Frame) => boolean,
): Frame | undefined {
  for (const player of activePlayers) {
    const frame = read(player);
    if (hasChoice(frame)) return frame;
  }
}

export interface ObservationDefinition<State, Moves, View extends object> {
  /** All seats allowed to observe this position, including players waiting to act. */
  readonly players: (state: DeepReadonly<State>) => readonly string[];
  readonly status: (state: DeepReadonly<State>) => GameStatus;
  /** Hide other eligible seats when eligibility itself gives away private information. */
  readonly privateTurns?: boolean;
  /** Explicitly select the JSON fields this player may see. */
  readonly view: (context: { readonly state: DeepReadonly<State>; readonly player: string }) =>
    Synchronous<View> | DeepReadonly<Synchronous<View>>;
  /** Enumerate playable commands using only the information visible to this player. */
  readonly legalMoves: (
    context: Omit<PlayerObservation<View, Moves>, "legalMoves">,
  ) => readonly GameMove<Moves>[];
}

function playerIds(ids: unknown, roster?: ReadonlySet<string>): ReadonlySet<string> {
  if (!Array.isArray(ids)) throw new TypeError("Expected an array of player IDs.");
  const checked = new Set<string>();
  for (const id of snapshot(ids)) {
    if (typeof id !== "string" || !id.trim() || checked.has(id) || (roster && !roster.has(id))) {
      throw new TypeError("Invalid player IDs in game observations.");
    }
    checked.add(id);
  }
  return checked;
}

function publicStatus(status: GameStatus, roster: ReadonlySet<string>): GameStatus {
  // Rebuild the public shape rather than forwarding a game-owned object with
  // potentially private fields, getters or serialization hooks.
  if (!isPlainObject(status)) throw new TypeError("Invalid game status.");
  const phase = dataProperty(status, "phase", "Game status");
  if (phase === "playing") {
    const activePlayers = playerIds(dataProperty(status, "activePlayers", "Game status"), roster);
    return Object.freeze({ phase: "playing", activePlayers: Object.freeze([...activePlayers]) });
  }
  if (phase === "finished") {
    const winners = playerIds(dataProperty(status, "winners", "Game status"), roster);
    return Object.freeze({ phase: "finished", winners: Object.freeze([...winners]) });
  }
  throw new TypeError("Invalid game status.");
}

export function compileObservations<State extends object, Moves, View extends object>(
  definition: ObservationDefinition<State, Moves, View>,
  hasMove: (type: string) => boolean,
) {
  const { players, status, view, legalMoves, privateTurns = false } = definition;
  if (typeof privateTurns !== "boolean") throw new TypeError("Expected a boolean privateTurns option.");
  if (![players, status, view, legalMoves].every(fn => typeof fn === "function")) {
    throw new TypeError("Game observations require players, status, view and legalMoves functions.");
  }

  // Key by the host's revision, not by state that game callbacks or setup
  // history might retain after the document advances.
  type Position = { readonly state: DeepReadonly<State> };
  type Seat = { observation: PlayerObservation<View, Moves>; disclosed: boolean };
  type Revision = { roster: ReadonlySet<string>; status?: GameStatus; seats: Map<string, Seat> };
  const revisions = new WeakMap<Position, Revision>();
  function revision(position: Position): Revision {
    let entry = revisions.get(position);
    if (!entry) {
      const roster = playerIds(synchronous(players(position.state), "Observation players"));
      entry = { roster, seats: new Map() };
      revisions.set(position, entry);
    }
    return entry;
  }

  function readStatus(state: DeepReadonly<State>, entry: Revision) {
    return entry.status ??= publicStatus(synchronous(status(state), "Game status"), entry.roster);
  }

  function project(state: DeepReadonly<State>, player: string, current: GameStatus): PlayerObservation<View, Moves> {
    const visible = synchronous(view(Object.freeze({ state, player })), "Player view");
    if (!isPlainObject(visible)) {
      throw new TypeError("Player view must be a plain JSON object.");
    }
    const active = current.phase === "playing" && current.activePlayers.includes(player);
    const disclosed: GameStatus = current.phase === "playing"
      ? Object.freeze({ phase: "playing", activePlayers: Object.freeze(
        privateTurns ? (active ? [player] : []) : [...current.activePlayers],
      ) })
      : Object.freeze({ phase: "finished", winners: Object.freeze([...current.winners]) });
    const context = Object.freeze({ player, status: disclosed, view: snapshot<View>(visible, { label: "Player view" }) });
    if (!active) {
      return Object.freeze({ ...context, legalMoves: Object.freeze([]) });
    }

    const choices = synchronous(legalMoves(context), "Legal moves");
    if (!Array.isArray(choices)) throw new TypeError("Legal moves must be an array.");
    const commands = snapshot(choices, { label: "Legal moves" }).map(move => {
      if (!isPlainObject(move)) throw new TypeError("Legal moves must be plain objects.");
      const { type, payload } = move;
      if (!hasMove(type)) {
        throw new TypeError("Legal moves must use declared move names.");
      }
      return Object.freeze(payload === undefined ? { type } : { type, payload }) as GameMove<Moves>;
    });
    return Object.freeze({ ...context, legalMoves: Object.freeze(commands) });
  }

  function seat(state: DeepReadonly<State>, entry: Revision, player: string): Seat {
    let result = entry.seats.get(player);
    if (!result) {
      // Publish only after the complete view and menu have passed validation.
      result = { observation: project(state, player, readStatus(state, entry)), disclosed: false };
      entry.seats.set(player, result);
    }
    return result;
  }

  return {
    status(position: Position): GameStatus {
      return readStatus(position.state, revision(position));
    },
    observe(position: Position, player: string, disclose: boolean): PlayerObservation<View, Moves> | null {
      if (typeof player !== "string" || !player.trim()) return null;
      const entry = revision(position);
      if (!entry.roster.has(player)) return null;
      const result = seat(position.state, entry, player);
      if (disclose) {
        // A seat must not distinguish a hidden change from another read of
        // the same revision by comparing references, even nested ones.
        if (result.disclosed) return detached(result.observation);
        result.disclosed = true;
      }
      return result.observation;
    },
    all(position: Position) {
      const entry = revision(position);
      return {
        status: readStatus(position.state, entry),
        players: [...entry.roster].sort().map(player => seat(position.state, entry, player).observation),
      };
    },
  };
}
