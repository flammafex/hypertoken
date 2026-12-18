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

/*
 * engine/GameLoop.ts
 */
import { Emitter } from "../core/events.js";
import { Engine } from "./Engine.js";
import { IGameLoopState } from "../core/types.js";
import { IEngineAgent } from "./types.js";

/** Also used when a fresh match initializes its document in one pass. */
export function initialGameLoop(maxTurns = 100): IGameLoopState {
  return {
    turn: 0,
    running: false,
    activeAgentIndex: -1,
    phase: "setup",
    maxTurns: Number.isFinite(maxTurns) ? maxTurns : 100,
  };
}

export class GameLoop extends Emitter {
  engine: Engine;
  delay: number;

  // Track previous state to detect changes (initialized to match default CRDT state
  // so the first _syncState() call does not fire spurious events)
  private _lastState: Partial<IGameLoopState> = {
    turn: 0,
    running: false,
    activeAgentIndex: -1,
    phase: "setup",
  };
  private _notificationQueue: Array<{
    previous: Partial<IGameLoopState>;
    next: IGameLoopState;
  }> = [];
  private _notifying = false;

  constructor(engine: Engine, { maxTurns = 100, delay = 0 } = {}) {
    super();
    this.engine = engine;
    this.delay = delay;

    if (!this.engine.session.state.gameLoop) {
      this.engine.session.change("init loop", doc => {
        doc.gameLoop = initialGameLoop(maxTurns);
      });
    }

    // Listen for state changes to trigger events
    this.engine.on("state:updated", () => this._syncState());

    // Initialize local tracker
    this._syncState();
  }

  // --- STATE GETTERS (always read through engine.session, never a stored ref) ---
  get turn(): number { return this.engine.session.state.gameLoop?.turn ?? 0; }
  get running(): boolean { return this.engine.session.state.gameLoop?.running ?? false; }
  get activeAgentIndex(): number { return this.engine.session.state.gameLoop?.activeAgentIndex ?? -1; }
  get phase(): string { return this.engine.session.state.gameLoop?.phase ?? "setup"; }

  get maxTurns(): number { return this.engine.session.state.gameLoop?.maxTurns ?? Infinity; }
  set maxTurns(value: number) {
    this.engine.dispatch("game:setMaxTurns", { maxTurns: value });
  }

  // --- REACTIVE SYNC ---
  private _syncState() {
    const current = this.engine.session.state.gameLoop;
    if (!current) return;

    const previous = this._lastState;
    const next = { ...current } as IGameLoopState;
    // Reserve the transition before notifying listeners. A listener may
    // synchronously dispatch another loop action, which re-enters this method;
    // that nested evaluation is queued behind the current notification batch.
    this._lastState = next;

    if (next.turn === previous.turn &&
        next.running === previous.running &&
        next.activeAgentIndex === previous.activeAgentIndex &&
        next.phase === previous.phase) {
      return;
    }

    this._notificationQueue.push({ previous, next });
    this._drainNotifications();
  }

  private _drainNotifications() {
    if (this._notifying) return;

    this._notifying = true;
    try {
      while (this._notificationQueue.length > 0) {
        const transition = this._notificationQueue.shift()!;
        this._notifyTransition(transition.previous, transition.next);
      }
    } finally {
      this._notifying = false;
    }
  }

  private _notifyTransition(previous: Partial<IGameLoopState>, next: IGameLoopState) {
    const current = next;

    // 1. Detect Stop
    if (previous.running && !next.running) {
      this.emit("loop:stop", {
        payload: { reason: "state_change", phase: next.phase, turn: next.turn }
      });
      // A stop listener may have queued a newer state. Do not emit the old
      // transition's turn notification after that newer state is observed.
      if (this._notificationQueue.length > 0) return;
    }

    // 2. Detect Start
    if (!previous.running && next.running) {
      this.emit("loop:start", { payload: { turn: next.turn } });
      // A start listener may synchronously dispatch and queue a newer state.
      // Its turn notification must supersede this stale outer transition.
      if (this._notificationQueue.length > 0) return;
    }

    // 3. Detect Turn/Agent Change
    if (next.turn !== previous.turn ||
        next.activeAgentIndex !== previous.activeAgentIndex) {

       const agent = next.activeAgentIndex >= 0 && next.activeAgentIndex < this.engine._agents.length
         ? this.engine._agents[next.activeAgentIndex]
         : null;
       this.emit("turn:changed", {
        payload: {
          turn: current.turn,
          agent: agent?.name ?? "unknown"
        }
      });
    }

  }

  // --- CONTROLS ---
  start() {
    if (this.running) return;
    this.engine.dispatch("game:loopStart", {});
    this._syncState();
  }

  stop(reason = "manual") {
    this.engine.dispatch("game:loopStop", { phase: "stopped" });
    this._syncState();
  }

  get activeAgent(): IEngineAgent | null {
    const idx = this.activeAgentIndex;
    if (idx >= 0 && idx < this.engine._agents.length) {
      return this.engine._agents[idx];
    }
    return null;
  }
}
