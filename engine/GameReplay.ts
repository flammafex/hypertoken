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

import type { Engine } from "./Engine.js";
import type { GameCreateOptions, GameInstance, GameMove } from "./GameDefinition.js";
import {
  assertReplayCheckpoint, GameReplayDivergenceError, parseGameRecord,
  type GameRecord, type GameRecordHeader, type GameReplayCheckpoint, type RecordedGameDecision, type StoredGameRecord,
} from "./GameRecord.js";
import type { GameStatus, PlayerObservation } from "./PlayerObservation.js";
import { sameGameData, snapshot } from "./gameData.js";

/** Host-only cursor over a detached record. Only the prefix through index has been verified. */
export interface GameReplayDebugger<State, Moves, View extends object = object> {
  /** Number of decisions applied. Zero is the settled setup position. */
  readonly index: number;
  readonly length: number;
  readonly state: Readonly<State>;
  readonly checkpoint: GameReplayCheckpoint;
  readonly previousDecision: RecordedGameDecision<Moves> | null;
  /** The recorded input and expected outcome, not yet checked at this position. */
  readonly nextDecision: RecordedGameDecision<Moves> | null;
  status(): GameStatus;
  observe(player: string): PlayerObservation<View, Moves>;
  /** Move to a boundary in [0, length]. Return false if already there. */
  seek(index: number): Promise<boolean>;
  /** Return false at the end of the record. */
  stepForward(): Promise<boolean>;
  /** Return false at setup. */
  stepBack(): Promise<boolean>;
  /** Start independent recorded play at the current boundary. */
  fork(): GameInstance<State, Moves, View>;
  /** Release the internal match. Forks remain playable. */
  close(): Promise<void>;
}

/** Full replay, forward steps and prefix reconstruction share the same verifier. */
export function compileReplay<State, Moves, Options, View extends object>(
  id: string, version: number,
  create: (options: Options, config: GameCreateOptions) => Promise<GameInstance<State, Moves, View>>,
  requireRecording: (engine: Engine) => StoredGameRecord,
) {
  type Match = GameInstance<State, Moves, View>;

  function progress(match: Match, index: number): StoredGameRecord {
    const stored = requireRecording(match.engine);
    if (stored.decisions.length !== index) throw new Error("Unexpected additional decisions during replay.");
    return stored;
  }

  async function advance(match: Match, record: GameRecord<Moves>, index: number) {
    const { player, move, after, appliedRules } = record.decisions[index];
    const outcome = await match.playChecked(player, move as GameMove<Moves>);
    if (outcome.status === "rejected") {
      throw new Error(`Replay decision ${index} rejected (${outcome.code}): ${outcome.message}`);
    }
    if (outcome.status === "failed") {
      throw new Error(`Replay decision ${index} failed: ${outcome.message}`);
    }
    let actual: RecordedGameDecision<Moves>;
    try {
      const rules = match.engine.ruleEngine;
      if (rules && !rules.isIdle) await rules.whenIdle();
      actual = JSON.parse(progress(match, index + 1).decisions[index]);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new Error(`Replay decision ${index} failed: ${message}`, { cause: err });
    }
    assertReplayCheckpoint(after, actual.after, index);
    if (!sameGameData(appliedRules, actual.appliedRules)) throw new GameReplayDivergenceError(index, "rules");
  }

  async function replayTo(record: GameRecord<Moves>, count: number): Promise<Match> {
    const match = await create(record.options as Options, { seed: record.seed, record: true });
    try {
      const header: GameRecordHeader = JSON.parse(progress(match, 0).header);
      assertReplayCheckpoint(record.initial, header.initial, null);
      for (let index = 0; index < count; index++) await advance(match, record, index);
      return match;
    } catch (error) {
      await match.engine.shutdown();
      throw error;
    }
  }

  async function replay(input: unknown): Promise<Match> {
    const record = parseGameRecord<Moves>(input, id, version);
    return replayTo(record, record.decisions.length);
  }

  async function debugReplay(input: unknown): Promise<GameReplayDebugger<State, Moves, View>> {
    const record = parseGameRecord<Moves>(input, id, version);
    const { decisions } = record;
    let match: Match | undefined = await replayTo(record, 0);
    let index = 0;
    let moving = false;

    function current(): Match {
      if (moving) throw new Error("Replay debugger is busy.");
      if (!match) throw new Error("Replay debugger is closed.");
      progress(match, index);
      return match;
    }

    async function close() {
      if (moving) throw new Error("Replay debugger is busy.");
      const active = match;
      match = undefined;
      await active?.engine.shutdown();
    }

    async function seek(target: number): Promise<boolean> {
      const active = current();
      if (!Number.isSafeInteger(target) || target < 0 || target > decisions.length) {
        throw new RangeError(`Replay index must be an integer from 0 to ${decisions.length}.`);
      }
      if (target === index) return false;
      moving = true;
      try {
        if (target < index) {
          // Rebuild an exact prefix before releasing the old position. Engine undo
          // is coarser than a decision and would invalidate the recording.
          match = await replayTo(record, target);
          index = target;
          await active.engine.shutdown();
          return true;
        }
        while (index < target) {
          const before = active.engine.session.state;
          try {
            await advance(active, record, index);
          } catch (error) {
            if (active.engine.session.state !== before) await recover(active, error);
            throw error;
          }
          index++;
        }
        return true;
      } finally {
        moving = false;
      }
    }

    // A legal move can commit before its checkpoint or rule trace diverges.
    // Rebuild only on that path, rather than snapshotting every successful step.
    async function recover(active: Match, error: unknown) {
      match = undefined;
      await active.engine.shutdown();
      try {
        match = await replayTo(record, index);
      } catch (recovery) {
        throw new AggregateError([error, recovery], "Could not restore the verified replay prefix.", { cause: error });
      }
    }

    return Object.freeze({
      get index() { return index; },
      length: decisions.length,
      get state() { return snapshot(current().state); },
      get checkpoint() { return decisions[index - 1]?.after ?? record.initial; },
      get previousDecision() { return decisions[index - 1] ?? null; },
      get nextDecision() { return decisions[index] ?? null; },
      status: () => current().status(),
      observe: (player: string) => current().observe(player),
      seek,
      stepForward: () => seek(Math.min(index + 1, decisions.length)),
      stepBack: () => seek(Math.max(index - 1, 0)),
      fork: () => current().fork(),
      close,
    });
  }

  return { replay, debugReplay };
}
