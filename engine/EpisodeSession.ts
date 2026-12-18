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

import { Emitter } from "../core/events.js";
import type { IChronicle } from "../core/IChronicle.js";
import type { HyperTokenState } from "../core/types.js";
import type { Engine } from "./Engine.js";
import type { GameRecordHeader, RecordedGameDecision } from "./GameRecord.js";

// Simulation needs the dispatch lock and timeline, but the host must never
// receive a document Engine for a session without document capabilities.
export const episodeEngines = new WeakMap<object, Engine>();

function documentOnly(): never {
  throw new Error("This operation requires a document-backed match.");
}

/** Private to defineGame. Only the match-local setup and commit handlers write. */
export class EpisodeSession<Position, Moves> extends Emitter implements IChronicle {
  private revision: HyperTokenState;
  private readonly decisions: RecordedGameDecision<Moves>[] = [];

  constructor(defaults: HyperTokenState, private header?: GameRecordHeader) {
    super();
    this.revision = Object.freeze(defaults);
  }

  get state() { return this.revision; }
  get position() { return this.revision.game as Position; }
  get recording() { return this.header !== undefined; }

  commit(position: Position, decision?: RecordedGameDecision<Moves>) {
    // Every accepted command, even a no-op, advances the revision. The
    // append-only log stays private; no revision points to a previous one.
    const next = Object.freeze({ ...this.revision, game: position });
    if (decision) this.decisions.push(decision);
    this.revision = next;
    this.emit("state:changed", { doc: next, source: "local" });
  }

  record() {
    if (!this.header) throw new Error("This match is not recording.");
    return { ...this.header, decisions: this.decisions };
  }

  release() {
    // A closed seat may outlive a long recorded episode.
    this.decisions.length = 0;
    this.header = undefined;
    this.revision = {};
  }

  change = documentOnly;
  update = documentOnly;
  save = documentOnly;
  saveToBase64 = documentOnly;
  load = documentOnly;
  loadFromBase64 = documentOnly;
  newEpoch = documentOnly;
  fork = documentOnly;
  merge = documentOnly;
  initSyncState = documentOnly;
  generateSyncMessage = documentOnly;
  receiveSyncMessage = documentOnly;
}
