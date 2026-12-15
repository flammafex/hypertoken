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
import type { GameStatus, PlayerObservation } from "./PlayerObservation.js";
import type { PlayerMoveOutcome, PlayerSession } from "./PlayerSession.js";
import { sameGameData, synchronous, type DeepReadonly } from "./gameData.js";

export interface PlayerFrame {
  readonly player: string;
  /** Local to this adapter. Never derived from the host's document or history. */
  readonly menuId: number;
}

/** A UI or policy selects an action from the exact frame it observed. */
export interface PlayerAdapter<Frame extends PlayerFrame> {
  readonly observe: () => Frame;
  readonly play: (menuId: number, index: number) => Promise<PlayerMoveOutcome>;
}

export interface PlayerMenu<View, Moves> extends PlayerFrame {
  readonly view: DeepReadonly<View>;
  readonly status: GameStatus;
  readonly choices: readonly {
    readonly index: number;
    readonly label: string;
    readonly move: GameMove<Moves>;
  }[];
}

export type MoveLabel<View, Moves> = (move: GameMove<Moves>, observation: PlayerObservation<View, Moves>) => string;

const stale = Object.freeze({ status: "rejected", code: "STALE_POSITION" } as const);
const illegal = Object.freeze({ status: "rejected", code: "ILLEGAL_MOVE" } as const);
const busy = Object.freeze({ status: "rejected", code: "BUSY" } as const);

/** Like session observations, presentation errors must not forward application diagnostics. */
export function adapterValue<T>(name: string, compute: () => T): T {
  try {
    return synchronous(compute(), name);
  } catch {
    throw new Error(`${name} unavailable.`);
  }
}

/** Keep only the last visible decision and its exact command mapping. */
export function indexedAdapter<View, Moves, Frame extends PlayerFrame>(
  session: PlayerSession<View, Moves>,
  present: (source: PlayerObservation<View, Moves>, menuId: number) => {
    frame: Frame;
    actions: readonly (GameMove<Moves> | undefined)[];
  },
): PlayerAdapter<Frame> {
  let sequence = 0;
  let pending = false;
  let current: (ReturnType<typeof present> & { source: PlayerObservation<View, Moves> }) | undefined;

  function read() {
    try {
      const source = session.observe();
      if (current && !sameGameData(current.source, source)) current = undefined;
      return source;
    } catch (err) {
      current = undefined;
      throw err;
    }
  }

  function observe(): Frame {
    const source = read();
    if (!current) current = { source, ...present(source, ++sequence) };
    return current.frame;
  }

  async function play(menuId: number, index: number): Promise<PlayerMoveOutcome> {
    const menu = current;
    if (!menu || menu.frame.menuId !== menuId) return stale;
    if (pending) return busy;
    if (!Number.isSafeInteger(index) || index < 0 || index >= menu.actions.length) return illegal;
    const move = menu.actions[index];
    if (!move) return illegal;
    // A slot can still be legal when its meaning has changed, e.g. a new hand.
    // The session also checks legality and guards concurrent writes during play.
    try {
      read();
    } catch {
      return Object.freeze({ status: "failed" });
    }
    if (current !== menu) return stale;
    // A commit listener can run before play resolves, even on a move that
    // leaves this seat's view identical. Don't let it submit the menu twice.
    pending = true;
    try {
      const result = await session.play(move);
      if (result.status === "accepted" && current === menu) current = undefined;
      return result;
    } finally {
      pending = false;
    }
  }

  return Object.freeze({ observe, play });
}

/** Render a serializable menu for a terminal, browser or text client. */
export function createHumanAdapter<View, Moves>(
  session: PlayerSession<View, Moves>,
  label: MoveLabel<View, Moves> = move => move.payload === undefined
    ? move.type : `${move.type} ${JSON.stringify(move.payload)}`,
): PlayerAdapter<PlayerMenu<View, Moves>> {
  return indexedAdapter(session, (source, menuId) => {
    const { player, view, status, legalMoves } = source;
    const choices = legalMoves.map((move, index) => {
      const text = adapterValue("Move label", () => label(move, source));
      if (typeof text !== "string" || !text.trim()) throw new TypeError("Expected a nonempty move label.");
      return Object.freeze({ index, label: text, move });
    });
    const frame = Object.freeze({ player, menuId, view, status, choices: Object.freeze(choices) });
    return { frame, actions: legalMoves };
  });
}
