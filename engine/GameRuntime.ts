/*
 * Copyright 2026 The Carpocratian Church of Commonality and Equality, Inc.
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

import { clone } from "../core/serialize.js";
import { Action } from "./Action.js";
import { DispatchError, DispatchLane, dispatchRevision } from "./DispatchLane.js";
import type { BoundEpisode, GameMove, MoveOutcome } from "./GameDefinition.js";
import {
  parseGameRecord, type GameDecision, type GameRecord, type GameRecordHeader, type RecordedGameDecision,
} from "./GameRecord.js";
import type { GameStatus, PlayerObservation } from "./PlayerObservation.js";
import { bindPlayer } from "./PlayerSession.js";
import { MoveRejection, type DeepReadonly } from "./gameData.js";

export interface Position<State> {
  readonly state: DeepReadonly<State>;
  readonly cursor: number;
  readonly seed: number;
}

export interface PositionUpdate<State, Moves> {
  readonly before: object;
  readonly next: Position<State>;
  /** Document storage can reuse the exact bytes it will publish. */
  readonly decision: (json?: string) => RecordedGameDecision<Moves>;
}

export interface PositionStore<State, Moves> {
  readonly identity: object;
  readonly recording: boolean;
  read(): Position<State>;
  commit(update: PositionUpdate<State, Moves>): void;
  exportRecord(): GameRecord<Moves>;
  release(): void;
}

export type Play<State, Moves> = (
  store: PositionStore<State, Moves>, command: GameDecision<Moves>,
  commit: (update: PositionUpdate<State, Moves>) => unknown,
) => Promise<MoveOutcome>;

interface Runtime {
  readonly isClosed: boolean;
  readonly isIdle: boolean;
  readonly [dispatchRevision]: number;
  whenIdle(): Promise<void>;
}

export function requireOpen(runtime: Runtime) {
  if (runtime.isClosed) throw new Error("Match is closed.");
}

export function requireSettled(runtime: Runtime) {
  requireOpen(runtime);
  if (!runtime.isIdle) throw new Error("Cannot capture, compact or close a match while actions or rules are in flight.");
}

export function requireCurrent(identity: object, expected: object) {
  if (identity !== expected) throw new MoveRejection("STALE_POSITION", "The position changed while resolving the move.");
}

// This capability stays on the host. A menu ID compares only visible data.
interface SimulationControl {
  readonly isIdle: boolean;
  readonly revision: number;
  shutdown(): Promise<void>;
}
const controls = new WeakMap<object, SimulationControl>();

export function simulationControl(match: object) {
  const control = controls.get(match);
  if (!control) throw new TypeError("Expected a match created by defineGame().");
  return control;
}

export type BindEpisode<State, Moves, View> = (
  runtime: Runtime, store: PositionStore<State, Moves>,
  submit: (command: GameDecision<Moves>) => Promise<MoveOutcome>, shutdown: () => Promise<void>,
) => BoundEpisode<State, Moves, View>;

export function episodeBinder<State, Moves, View>(
  status: (position: Position<State>) => GameStatus,
  observe: (position: Position<State>, player: string, disclose: boolean) => PlayerObservation<View, Moves>,
): BindEpisode<State, Moves, View> {
  return (runtime, store, submit, shutdown) => {
    function current() {
      requireOpen(runtime);
      return store.read();
    }
    const read = (player: string) => observe(current(), player, true);
    async function playChecked(player: string, move: GameMove<Moves>): Promise<MoveOutcome> {
      try {
        return await submit({ player, move });
      } catch (err) {
        const cause = err instanceof DispatchError ? err.cause : err;
        if (cause instanceof MoveRejection) return { status: "rejected", code: cause.code, message: cause.message };
        return {
          status: "failed", message: err instanceof Error ? err.message : String(err),
          stateMayHaveChanged: err instanceof DispatchError && err.stateMayHaveChanged,
        };
      }
    }

    const recording = store.recording;
    const host: BoundEpisode<State, Moves, View> = {
      get recording() { return recording; },
      exportRecord() {
        requireSettled(runtime);
        return store.exportRecord();
      },
      get seed() { return current().seed; },
      get state() { return clone(current().state) as State; },
      status: () => status(current()),
      observe: read,
      forPlayer(player) {
        observe(current(), player, false);
        return bindPlayer(player, read, playChecked);
      },
      async play(player, move) { await submit({ player, move }); },
      playChecked,
      whenIdle: () => runtime.whenIdle(),
      async close() {
        if (runtime.isClosed) return;
        requireSettled(runtime);
        await shutdown();
      },
    };
    controls.set(host, {
      get isIdle() { return runtime.isIdle; },
      get revision() { return runtime[dispatchRevision]; },
      shutdown,
    });
    return host;
  };
}

class MemoryStore<State, Moves> implements PositionStore<State, Moves> {
  private readonly decisions: RecordedGameDecision<Moves>[] = [];

  constructor(private current: Position<State> | undefined, private header?: GameRecordHeader) {}

  get identity(): object { return this.current ?? this; }
  get recording() { return this.header !== undefined; }
  read() {
    if (!this.current) throw new Error("Match is closed.");
    return this.current;
  }

  commit({ before, next, decision }: PositionUpdate<State, Moves>) {
    // Resolve every user callback before changing either value.
    const entry = this.header && decision();
    requireCurrent(this.identity, before);
    if (entry) this.decisions.push(entry);
    this.current = next;
  }

  exportRecord() {
    if (!this.header) throw new Error("This match is not recording.");
    const { gameId, gameVersion } = this.header;
    return parseGameRecord<Moves>({ ...this.header, decisions: this.decisions }, gameId, gameVersion);
  }

  release() {
    this.decisions.length = 0;
    this.current = undefined;
    this.header = undefined;
  }
}

export function memoryEpisode<State, Moves, View>(
  initial: Position<State>, header: GameRecordHeader | undefined,
  play: Play<State, Moves>, bind: BindEpisode<State, Moves, View>,
) {
  const store = new MemoryStore<State, Moves>(initial, header);
  const lane = new DispatchLane(() => store.identity);
  return bind(lane, store, command => {
    const action = new Action("game:play", { ...command });
    return lane.dispatch(action, true, () =>
      play(store, action.payload as { player: string; move: GameMove<Moves> }, update => store.commit(update)));
  }, async () => {
    lane.close();
    store.release();
  });
}
