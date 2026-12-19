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
import type { HyperTokenState } from "../core/types.js";
import { Engine } from "./Engine.js";
import type { BoundMatch, GameSnapshot } from "./GameDefinition.js";
import { initialGameLoop } from "./GameLoop.js";
import { GAME_RANDOM_ALGORITHM, isUint32 } from "./GameRandom.js";
import {
  assertReplayCheckpoint, canonicalJSON, parseGameRecord,
  type GameRecordHeader, type GameReplayCheckpoint, type StoredGameRecord,
} from "./GameRecord.js";
import {
  requireCurrent, requireOpen, requireSettled,
  type BindEpisode, type Play, type Position, type PositionStore, type PositionUpdate,
} from "./GameRuntime.js";
import type { ActionHandler } from "./actions.js";
import { isPlainObject, sameGameData, snapshot, synchronous, type DeepReadonly } from "./gameData.js";
import type { IEngineSnapshot } from "./types.js";

const RECORDED_COMMIT_SOURCE = "game:recordedCommit";

function documentContent(value: unknown): unknown {
  if (isImmutableString(value)) return { immutable: value.val };
  if (Array.isArray(value)) return value.map(documentContent);
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).map(key => [key, documentContent((value as Record<string, unknown>)[key])]));
}

function storedPosition(json: string, cursor: number) {
  return new ImmutableString(`{"cursor":${cursor},"position":${json}}`);
}

interface Definition<State, Moves, View> {
  id: string;
  version: number;
  orderedKeys: boolean;
  install?: (engine: Engine) => void;
  checkpoint: (position: Position<State>) => GameReplayCheckpoint;
  play: Play<State, Moves>;
  bindEpisode: BindEpisode<State, Moves, View>;
}

/** All document-specific identity, encoding and journal ownership stays here. */
export function documentGame<State extends object, Moves, View>({
  id, version, orderedKeys, install, checkpoint, play, bindEpisode,
}: Definition<State, Moves, View>) {
  const positions = new WeakMap<HyperTokenState, Position<State>>();
  const stores = new WeakMap<Engine, DocumentStore>();

  function readPosition(doc: HyperTokenState) {
    const tag = doc.gameDefinition as { id?: unknown; version?: unknown; random?: unknown } | undefined;
    if (!isPlainObject(tag) || tag?.id !== id || tag.version !== version) {
      throw new Error(`Incompatible game document: expected ${id} version ${version}.`);
    }
    const random = tag.random as { algorithm?: unknown; seed?: unknown } | undefined;
    if (!isPlainObject(random) || random?.algorithm !== GAME_RANDOM_ALGORITHM || !isUint32(random.seed)) {
      throw new TypeError("Incompatible game document: missing or invalid random state.");
    }
    const cached = positions.get(doc);
    if (cached && cached.seed === random.seed) return cached;
    let stored: unknown;
    try {
      stored = isImmutableString(doc.game) ? JSON.parse(doc.game.val) : undefined;
    } catch {
      // Report a malformed document below without printing its contents.
    }
    const { cursor, position } = (isPlainObject(stored) ? stored : {}) as { cursor?: unknown; position?: unknown };
    if (!isPlainObject(position) || Object.keys(stored as object).length !== 2) {
      throw new TypeError("Game document is missing a valid position.");
    }
    if (!isUint32(cursor)) throw new TypeError("Incompatible game document: invalid random cursor.");
    const state = snapshot<State>(position as State, { source: "document", orderedKeys });
    const current = { state, cursor, seed: random.seed };
    positions.set(doc, current);
    return current;
  }

  function remember(doc: HyperTokenState, stored: ImmutableString, current: Position<State>) {
    // A synchronous listener may already have read or replaced the document.
    const game = doc.game;
    if (!positions.has(doc) && isImmutableString(game) && game.val === stored.val) positions.set(doc, current);
  }

  function readRecord(doc: HyperTokenState) {
    const stored = doc.gameRecord as StoredGameRecord;
    if (!isPlainObject(stored) || !isImmutableString(stored.header) || !Array.isArray(stored.decisions) ||
        Object.keys(stored).length !== 2) throw new TypeError("Invalid stored game record.");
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

  class DocumentStore implements PositionStore<State, Moves> {
    private tip?: HyperTokenState;
    private armed = false;
    private invalidated = false;
    initial?: { position: Position<State>; stored: ImmutableString };

    constructor(private readonly engine: Engine) {}
    get identity() { return this.engine.session.state; }
    get recording() { return this.tip !== undefined; }
    read() { return readPosition(this.identity); }

    verify(fresh?: Position<State>, header?: GameRecordHeader) {
      const doc = this.identity;
      const current = this.read();
      if (doc.gameRecord === undefined) return;
      const record = readRecord(doc);
      if (record.seed !== current.seed) throw new TypeError("Game record seed does not match the document.");
      const index = record.decisions.length - 1;
      const actual = fresh === current && header ? header.initial : checkpoint(current);
      assertReplayCheckpoint(record.decisions[index]?.after ?? record.initial, actual, index < 0 ? null : index);
      if (this.identity !== doc) throw new Error("The document changed while verifying the game record.");
      this.tip = doc;
      this.engine.session.on("state:changed", this.track);
    }

    // The Engine can relay first. A reentrant host write must not be mistaken
    // for our commit, even while the guard is armed.
    private readonly track = ({ payload: { doc, source } }: { payload: { doc: HyperTokenState; source: string } }) => {
      if (this.invalidated) return;
      if (doc === this.identity && doc !== this.tip) {
        if (this.armed && source === RECORDED_COMMIT_SOURCE) {
          this.armed = false;
          this.tip = doc;
          return;
        }
        if (!this.armed && source === "epoch") {
          try {
            if (sameGameData(documentContent(this.tip), documentContent(doc))) {
              this.tip = doc;
              return;
            }
          } catch {
            // An unverifiable epoch invalidates the journal.
          }
        }
      }
      if (doc !== this.tip || doc !== this.identity) this.invalidated = true;
    };

    commit({ before, next, decision }: PositionUpdate<State, Moves>) {
      const json = canonicalJSON(next.state);
      const stored = storedPosition(json, next.cursor);
      const entry = !this.invalidated && this.tip === before ? decision(json) : undefined;
      requireOpen(this.engine);
      requireCurrent(this.identity, before);
      const current = this.identity.game;
      this.armed = !!entry;
      try {
        this.engine.session.change("game:commitPosition", doc => {
          if (!isImmutableString(current) || current.val !== stored.val) doc.game = stored;
          if (entry) (doc.gameRecord as StoredGameRecord).decisions.push(new ImmutableString(JSON.stringify(entry)));
        }, entry ? RECORDED_COMMIT_SOURCE : undefined);
        remember(this.identity, stored, next);
      } finally {
        this.armed = false;
        if (entry && this.tip !== this.identity) this.invalidated = true;
      }
    }

    journal(): StoredGameRecord {
      if (!this.recording) throw new Error("This match is not recording.");
      requireSettled(this.engine);
      if (this.invalidated) throw new Error("Game record was invalidated by a document change outside game:play.");
      if (this.tip !== this.identity) throw new Error("Cannot capture a match while a document change is being published.");
      return this.identity.gameRecord as StoredGameRecord;
    }

    exportRecord() {
      this.journal();
      return readRecord(this.identity);
    }

    requireCapture() {
      if (this.recording) this.journal();
      else {
        requireSettled(this.engine);
        this.read();
      }
    }

    release() {
      if (this.recording) this.engine.session.off("state:changed", this.track);
      this.tip = undefined;
    }
  }

  function storeFor(engine: Engine) {
    const existing = stores.get(engine);
    if (existing) return existing;
    const store = new DocumentStore(engine);
    stores.set(engine, store);
    engine.once("engine:shutdown", () => store.release());
    return store;
  }

  const guard = Symbol("game:commitPosition");
  const localActions: Record<string, ActionHandler> = {
    "game:play": (engine, command, context) => play(storeFor(engine), command,
      update => context!.mutate("game:commitPosition", { guard, update })),
    "game:commitPosition"(engine, payload) {
      if (payload?.guard !== guard) throw new Error("game:commitPosition is an internal action.");
      storeFor(engine).commit(payload.update);
    },
    "game:setPosition"(engine, { value, cursor } = {}) {
      requireOpen(engine);
      if (!isPlainObject(value)) throw new TypeError("game:setPosition requires a plain position object.");
      const store = storeFor(engine);
      const next = cursor === undefined ? store.read().cursor : cursor;
      if (!isUint32(next)) throw new TypeError("game:setPosition requires a uint32 random cursor.");
      // Only create() has access to this Engine before setup dispatch completes.
      const fresh = store.initial;
      store.initial = undefined;
      const stored = fresh?.stored ?? storedPosition(canonicalJSON(snapshot(value, {
        source: "position", label: "Game position",
      })), next);
      engine.session.change("game:setPosition", doc => { doc.game = stored; });
      if (fresh) remember(store.identity, stored, fresh.position);
    },
  };

  function bind(engine: Engine, fresh?: Position<State>, header?: GameRecordHeader): BoundMatch<State, Moves, View> {
    const store = storeFor(engine);
    store.verify(fresh, header);
    synchronous(install?.(engine), "Game install");
    requireOpen(engine);
    const host = bindEpisode(engine, store, command => engine.dispatch("game:play", { ...command }), () => engine.shutdown());
    return Object.assign(host, {
      engine,
      fork() {
        store.requireCapture();
        return reconstruct(engine.fork());
      },
      snapshot() {
        store.requireCapture();
        return { gameId: id, version, engine: snapshot(engine.snapshot(), { mutable: true, label: "Game snapshot" }) };
      },
      async persist(storage: StorageAdapter, name?: string, description?: string) {
        store.requireCapture();
        await engine.useStorage(storage).persist(name, description);
      },
      compact() {
        store.requireCapture();
        engine.compact();
      },
    });
  }

  function discard(engine: Engine) {
    return engine.shutdown().catch(err => { engine.emit("engine:error", { payload: { err } }); });
  }

  function reconstruct(engine: Engine, saved?: DeepReadonly<IEngineSnapshot>) {
    try {
      if (saved) engine.restore(saved);
      return bind(engine);
    } catch (error) {
      void discard(engine);
      throw error;
    }
  }

  return {
    requireRecording: (engine: Engine) => storeFor(engine).journal(),
    async create(position: Position<State>, header: GameRecordHeader | undefined, json: string) {
      const { seed, state, cursor } = position;
      const session = new Chronicle({
        gameDefinition: { id, version, random: { algorithm: GAME_RANDOM_ALGORITHM, seed } },
        ...(header && { gameRecord: { header: new ImmutableString(JSON.stringify(header)), decisions: [] } }),
        zoneOrderingVersion: ORDERING_VERSION, gameLoop: initialGameLoop(),
      });
      const engine = new Engine({ session, localActions });
      try {
        storeFor(engine).initial = { position, stored: storedPosition(json, cursor) };
        await engine.dispatch("game:setPosition", { value: state, cursor });
        return bind(engine, position, header);
      } catch (error) {
        await discard(engine);
        throw error;
      }
    },
    restore(saved: DeepReadonly<GameSnapshot>) {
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
    async resume(storage: StorageAdapter, name?: string) {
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
  };
}
