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
 * core/Space.ts
 */
import { Emitter } from "./events.js";
import { Chronicle } from "./Chronicle.js";
import { IPlacementCRDT, IToken } from "./types.js";
import { sanitizeToken } from "./serialize.js";
import { Stack } from "./Stack.js";
import { Source } from "./Source.js";
import { generateId } from "./crypto.js";
import { shuffleArray } from "./random.js";
import {
  deleteRanks,
  findEntryIndex,
  orderedEntries,
  orderedEntriesUnion,
  orderedEntryId,
  rankForIndex,
  generateEntryId,
  assertSpaceOrdering,
  assertStackOrdering,
  ORDERING_VERSION,
} from "./order.js";

export interface SpreadZone {
  id: string;
  x?: number;
  y?: number;
  label?: string;
}

export interface SpaceOptions {
  autoInit?: boolean;
}

export interface SpaceEvent {
  type: string;
  timestamp: number;
  [key: string]: unknown;
}

/**
 * Space: CRDT-backed spatial zone management
 * Manages 2D placement of tokens in named zones with locking and layout patterns
 */
export class Space extends Emitter {
  public readonly session: Chronicle;

  name: string;
  spreads: Record<string, SpreadZone[]> = {};
  log: SpaceEvent[] = [];

  /**
   * Create a new Space
   * @param session - Chronicle instance for CRDT state management
   * @param name - Name of this space
   * @throws Error if session is null/undefined
   */
  constructor(session: Chronicle, name: string = "space", { autoInit = true }: SpaceOptions = {}) {
    super();

    if (!session) {
      throw new Error("Space requires a valid Chronicle session");
    }

    this.session = session;
    this.name = name;

    // A newly created space owns an initialized ordering container. Existing
    // documents are deliberately left untouched until explicit migration.
    if (autoInit && !this.session.state.zones && this.session.state.zoneOrderingVersion === undefined) {
      this.session.change("initialize space", (doc) => {
        doc.zoneOrderingVersion = ORDERING_VERSION;
      });
    }
  }

  /** Construct a facade without initializing or otherwise writing the document. */
  static fromDocument(session: Chronicle, name: string = "space"): Space {
    return new Space(session, name, { autoInit: false });
  }

  // ... (Rest of the class implementation remains unchanged)
  // Include all original methods below
  // --- HELPERS ---

  // Helper to sanitize token data for CRDT

  private _orderingState(): typeof this.session.state {
    assertSpaceOrdering(this.session.state);
    return this.session.state;
  }

  get zones(): string[] {
    const zones = this._orderingState().zones;
    if (!zones) return [];
    return Object.keys(zones).filter(k => !k.startsWith("_lock:"));
  }

  toJSON(): any {
    const state = this._orderingState();
    const zones: Record<string, unknown> = {};
    const src = state.zones;
    if (src) {
      for (const k of Object.keys(src)) {
        if (!k.startsWith("_lock:")) {
          zones[k] = orderedEntries(src[k] as IPlacementCRDT[], state.zoneRanks?.[k]);
        }
      }
    }
    return {
      name: this.name,
      zones,
      log: this.log
    };
  }

  snapshot(): any {
    return this.toJSON();
  }

  zone(name: string): readonly IPlacementCRDT[] {
    const state = this._orderingState();
    const zone = state.zones?.[name];
    if (!zone) return [];
    return orderedEntries(zone, state.zoneRanks?.[name]);
  }

  zoneCount(name: string): number {
    return this.zone(name).length;
  }

  cards(zoneName?: string): readonly IPlacementCRDT[] {
    if (zoneName) return this.zone(zoneName);
    const state = this._orderingState();
    const zones = state.zones;
    if (!zones) return [];
    const all: IPlacementCRDT[] = [];
    for (const k of Object.keys(zones)) {
      if (k.startsWith("_lock:")) continue;
      all.push(...orderedEntries(zones[k] as IPlacementCRDT[], state.zoneRanks?.[k]));
    }
    return all;
  }

  findCard(idOrFn: string | ((p: IPlacementCRDT) => boolean)): IPlacementCRDT | null {
    const all = this.cards();
    if (typeof idOrFn === "function") {
      return all.find(idOrFn) || null;
    }
    return all.find(p => p.id === idOrFn) || null;
  }

  _isLocked(name: string): boolean {
    const zones = this.session.state.zones;
    if (!zones) return false;
    return (zones as any)["_lock:" + name] === true;
  }

  /**
   * Place a token in a zone
   * @param zoneName - Name of the zone
   * @param token - Token to place
   * @param opts - Placement options (position, face up, etc.)
   * @returns Placement object or null if zone is locked
   * @throws Error if token is invalid
   * @emits space:locked if zone is locked
   */
  place(zoneName: string, token: IToken, opts: Partial<IPlacementCRDT> = {}): IPlacementCRDT | null {
    if (!token || !token.id) {
      throw new Error("Cannot place invalid token (missing id)");
    }

    this._orderingState();

    if (this._isLocked(zoneName)) {
      this.emit("space:locked", { operation: "place", zoneName });
      return null;
    }

    const safeToken = sanitizeToken(token);

    const placement: IPlacementCRDT = {
      id: generateId(),
      tokenId: token.id,
      tokenSnapshot: safeToken,
      x: opts.x ?? 0,
      y: opts.y ?? 0,
      faceUp: opts.faceUp ?? true,
      label: opts.label ?? null,
      ts: Date.now(),
      reversed: !!token._rev,
      tags: []
    };

    this.session.change(`place card in ${zoneName}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      if (!doc.zoneRanks) doc.zoneRanks = {};
      const zoneRanks = doc.zoneRanks;
      if (!doc.zones[zoneName]) {
        doc.zones[zoneName] = [];
        zoneRanks[zoneName] = {};
      }
      const ranks = zoneRanks[zoneName];
      const zone = doc.zones[zoneName];
      const rank = rankForIndex(orderedEntries(zone, ranks), ranks, zone.length);
      doc.zones[zoneName].push(placement);
      ranks[placement.id] = rank;
    });

    this.log.push({ type: "place", zoneName, placementId: placement.id, timestamp: Date.now() });
    this.emit("space:place", placement);
    return placement;
  }

  /**
   * Move a placement from one zone to another
   * @param fromZone - Source zone name
   * @param toZone - Destination zone name
   * @param placementId - ID of placement to move
   * @param opts - Optional new position
   * @throws Error if placement not found
   * @emits space:locked if either zone is locked
   * @emits space:notFound if placement doesn't exist
   */
  move(fromZone: string, toZone: string, placementId: string, opts: { x?: number; y?: number } = {}): void {
    this._orderingState();
    if (this._isLocked(fromZone) || this._isLocked(toZone)) {
      this.emit("space:locked", { operation: "move", fromZone, toZone });
      return;
    }

    let found = false;
    this.session.change(`move card from ${fromZone} to ${toZone}`, (doc) => {
      if (!doc.zones) return;
      const from = doc.zones[fromZone];
      if (!from) return;

      const idx = from.findIndex(p => p.id === placementId);
      if (idx === -1) return;

      found = true;
      const [placement] = from.splice(idx, 1);
      const zoneRanks = doc.zoneRanks!;
      if (!zoneRanks[fromZone]) throw new Error("Space source zone ordering sidecar is corrupt.");
      const fromRanks = zoneRanks[fromZone];
      deleteRanks(fromRanks, [placementId]);

      // Materialize the spliced placement into a plain object before mutating
      // and re-pushing it. Pushing the Automerge proxy into another zone's list
      // throws "Cannot create a reference to an existing document object".
      const plain = JSON.parse(JSON.stringify(placement));
      if (opts.x !== undefined) plain.x = opts.x;
      if (opts.y !== undefined) plain.y = opts.y;

      if (!doc.zones[toZone]) {
        doc.zones[toZone] = [];
        zoneRanks[toZone] = {};
      }
      const toRanks = zoneRanks[toZone];
      const destination = doc.zones[toZone];
      const rank = rankForIndex(orderedEntries(destination, toRanks), toRanks, destination.length);
      doc.zones[toZone].push(plain);
      toRanks[placementId] = rank;
    });

    if (!found) {
      this.emit("space:notFound", { operation: "move", placementId, fromZone });
      return;
    }

    this.log.push({ type: "move", fromZone, toZone, placementId, timestamp: Date.now() });
    this.emit("space:move", { fromZone, toZone, placementId });
  }

  /**
   * Flip a placement face up or face down
   * @param zoneName - Zone name
   * @param placementId - Placement ID
   * @param faceUp - Optional explicit face state (toggles if not provided)
   * @emits space:locked if zone is locked
   * @emits space:notFound if placement doesn't exist
   */
  flip(zoneName: string, placementId: string, faceUp?: boolean): void {
    this._orderingState();
    if (this._isLocked(zoneName)) {
      this.emit("space:locked", { operation: "flip", zoneName });
      return;
    }

    let found = false;
    this.session.change(`flip card in ${zoneName}`, (doc) => {
      if (!doc.zones) return;
      const zone = doc.zones[zoneName];
      if (!zone) return;
      const placement = zone.find(p => p.id === placementId);
      if (placement) {
        found = true;
        placement.faceUp = faceUp !== undefined ? faceUp : !placement.faceUp;
      }
    });

    if (!found) {
      this.emit("space:notFound", { operation: "flip", placementId, zoneName });
      return;
    }

    this.log.push({ type: "flip", zoneName, placementId, faceUp, timestamp: Date.now() });
    this.emit("space:flip", { id: placementId, faceUp });
  }

  /**
   * Remove a placement from a zone
   * @param zoneName - Zone name
   * @param placementId - Placement ID
   * @emits space:locked if zone is locked
   * @emits space:notFound if placement doesn't exist
   */
  remove(zoneName: string, placementId: string): void {
    this._orderingState();
    if (this._isLocked(zoneName)) {
      this.emit("space:locked", { operation: "remove", zoneName });
      return;
    }

    let found = false;
    this.session.change(`remove card from ${zoneName}`, (doc) => {
      if (!doc.zones) return;
      const zone = doc.zones[zoneName];
      if (zone) {
        const idx = zone.findIndex(p => p.id === placementId);
        if (idx >= 0) {
          zone.splice(idx, 1);
          if (doc.zoneRanks && doc.zoneRanks[zoneName]) {
            deleteRanks(doc.zoneRanks[zoneName], [placementId]);
          }
          found = true;
        }
      }
    });

    if (!found) {
      this.emit("space:notFound", { operation: "remove", placementId, zoneName });
      return;
    }

    this.log.push({ type: "remove", zoneName, placementId, timestamp: Date.now() });
    this.emit("space:remove", { id: placementId });
  }

  clear(): void {
    this._orderingState();
    this.session.change("clear space", (doc) => {
      doc.zones = {};
      doc.zoneRanks = {};
    });
    this.log = [];
    this.emit("space:clear");
  }

  createZone(id: string, { label = id, x = 0, y = 0 } = {}): this {
    this._orderingState();
    this.session.change(`create zone ${id}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      if (!doc.zoneRanks) doc.zoneRanks = {};
      if (!doc.zones[id]) {
        doc.zones[id] = [];
        doc.zoneRanks![id] = {};
      }
    });
    this.emit("zone:created", { payload: { id, label, x, y } });
    return this;
  }

  deleteZone(id: string): this {
    this._orderingState();
    this.session.change(`delete zone ${id}`, (doc) => {
      if (doc.zones) delete doc.zones[id];
      if (doc.zoneRanks) delete doc.zoneRanks[id];
    });
    this.emit("zone:deleted", { payload: { id } });
    return this;
  }

  clearZone(name: string): this {
    this._orderingState();
    if (this._isLocked(name)) return this;
    this.session.change(`clear zone ${name}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      if (!doc.zoneRanks) doc.zoneRanks = {};
      doc.zones[name] = [];
      doc.zoneRanks[name] = {};
    });
    this.emit("space:clearZone", { name });
    return this;
  }

  lockZone(id: string, locked = true): this {
    this._orderingState();
    this.session.change(`lock zone ${id}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      if (!doc.zoneRanks) doc.zoneRanks = {};
      (doc.zones as any)["_lock:" + id] = locked;
    });
    this.emit("zone:locked", { payload: { id, locked } });
    return this;
  }

  transferZone(fromZone: string, toZone: string): number {
    this._orderingState();
    if (this._isLocked(fromZone) || this._isLocked(toZone)) return 0;
    let count = 0;
    this.session.change(`transfer ${fromZone} to ${toZone}`, (doc) => {
      if (!doc.zones) return;
      const from = doc.zones[fromZone];
      if (!from || from.length === 0) return;

      const zoneRanks = doc.zoneRanks;
      if (!zoneRanks) throw new Error("Space ordering sidecar is corrupt.");
      if (!zoneRanks[fromZone]) throw new Error("Space source zone ordering sidecar is corrupt.");
      if (!doc.zones[toZone]) {
        doc.zones[toZone] = [];
        zoneRanks[toZone] = {};
      }
      const fromRanks = zoneRanks[fromZone];
      const toRanks = zoneRanks[toZone];
      const ordered = orderedEntries(from, fromRanks);
      const ids = ordered.map(item => orderedEntryId(item));
      const indexes = ids.map(id => findEntryIndex(from, id)).sort((a, b) => b - a);
      const items = ordered.map(item => JSON.parse(JSON.stringify(item)) as IPlacementCRDT);
      for (const index of indexes) from.splice(index, 1);
      deleteRanks(fromRanks, ids);
      const destination = doc.zones[toZone];
      for (const item of items) {
        const rank = rankForIndex(orderedEntries(destination, toRanks), toRanks, destination.length);
        destination.push(item);
        toRanks[item.id] = rank;
      }
      count = items.length;
    });
    this.emit("space:transferZone", { fromZone, toZone, count });
    return count;
  }

  fan(zoneName: string, opts: any = {}): void {
    this.spreadZone(zoneName, { pattern: "arc", ...opts });
  }

  stackZone(id: string): this {
    this._orderingState();
    if (this._isLocked(id)) return this;
    this.session.change(`stack zone ${id}`, (doc) => {
      if (!doc.zones) return;
      const arr = doc.zones[id];
      if (arr) {
        for (const placement of orderedEntries(arr, doc.zoneRanks?.[id])) {
          const item = arr.find(p => p.id === placement.id);
          if (item) { item.x = 0; item.y = 0; }
        }
      }
    });
    this.emit("zone:stacked", { payload: { id } });
    return this;
  }

  spreadZone(id: string, { pattern = "linear", angleStep = 15, radius = 100 } = {}): this {
    this._orderingState();
    if (this._isLocked(id)) return this;
    this.session.change(`spread zone ${id}`, (doc) => {
      if (!doc.zones) return;
      const arr = doc.zones[id];
      if (!arr) return;
      const ordered = orderedEntries(arr, doc.zoneRanks?.[id]);
      if (pattern === "arc") {
        ordered.forEach((placement, i) => {
          const p = arr.find(item => item.id === placement.id);
          if (!p) return;
          const a = (i - ordered.length / 2) * angleStep * Math.PI / 180;
          p.x = Math.cos(a) * radius;
          p.y = Math.sin(a) * radius;
        });
      } else {
        ordered.forEach((placement, i) => {
          const p = arr.find(item => item.id === placement.id);
          if (p) { p.x = i * angleStep; p.y = 0; }
        });
      }
    });
    this.emit("zone:spread", { payload: { id, pattern } });
    return this;
  }

  shuffleZone(name: string, seed?: number | null): void {
    this._orderingState();
    if (this._isLocked(name)) return;

    this.session.change(`shuffle zone ${name}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      const zone = doc.zones[name];
      if (!zone || zone.length === 0) return;
      const zoneRanks = doc.zoneRanks!;
      const ranks = zoneRanks[name];
      const items = orderedEntries(zone, ranks);
      shuffleArray(items, seed);
      // Shuffle is deliberately a rank-only mutation.  The placement list is
      // never replaced or reinserted.
      items.forEach((item, rank) => { ranks[item.id] = rank; });
    });
    this.log.push({ type: "shuffleZone", name, timestamp: Date.now() });
  }

  pile(name: string): readonly IPlacementCRDT[] {
    return this.zone(name);
  }

  peekZone(name: string, n: number = 1): IPlacementCRDT | IPlacementCRDT[] | null {
    const pile = this.zone(name);
    if (pile.length === 0) return null;
    if (n === 1) return pile[pile.length - 1];
    return pile.slice(-n).reverse();
  }

  drawFromZone(name: string, n: number = 1): IPlacementCRDT[] {
    this._orderingState();
    if (this._isLocked(name)) return [];
    if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return [];
    let drawn: IPlacementCRDT[] = [];
    this.session.change(`draw ${n} from ${name}`, (doc) => {
      if (!doc.zones) return;
      const zone = doc.zones[name];
      if (zone && zone.length > 0) {
        const amount = Math.min(n, zone.length);
        const zoneRanks = doc.zoneRanks!;
        const ranks = zoneRanks[name];
        const ordered = orderedEntries(zone, ranks);
        const ids = ordered.slice(-amount).map(item => item.id);
        const indexes = ids.map(id => findEntryIndex(zone, id)).sort((a, b) => b - a);
        const removed = new Map<string, IPlacementCRDT>();
        for (const index of indexes) {
          const [item] = zone.splice(index, 1);
          if (item) removed.set(item.id, JSON.parse(JSON.stringify(item)) as IPlacementCRDT);
        }
        drawn = ids.map(id => removed.get(id)).filter((item): item is IPlacementCRDT => !!item).reverse();
        deleteRanks(ranks, ids);
      }
    });
    this.emit("space:drawFromZone", { zone: name, count: drawn.length });
    return drawn;
  }

  pushToZone(name: string, cards: IPlacementCRDT | IPlacementCRDT[]): void {
    this._orderingState();
    if (this._isLocked(name)) return;
    const arr = Array.isArray(cards) ? cards : [cards];
    if (arr.length === 0) return;

    this.session.change(`push ${arr.length} to ${name}`, (doc) => {
      if (!doc.zones) doc.zones = {};
      if (!doc.zoneRanks) doc.zoneRanks = {};
      if (!doc.zones[name]) doc.zones[name] = [];
      const zoneRanks = doc.zoneRanks;
      if (!zoneRanks[name]) zoneRanks[name] = {};
      const ranks = zoneRanks[name];
      const zone = doc.zones[name];
      for (const card of arr) {
        const rank = rankForIndex(orderedEntries(zone, ranks), ranks, zone.length);
        const plain = JSON.parse(JSON.stringify(card)) as IPlacementCRDT;
        zone.push(plain);
        ranks[plain.id] = rank;
      }
    });
    this.emit("space:pushToZone", { zone: name, count: arr.length });
  }

  returnToStack(stack: Stack, zoneName: string, n: number = 1, { toTop = true } = {}): IToken[] {
    const removedPlacements = this.drawFromZone(zoneName, n);
    const tokens = removedPlacements.map(p => p.tokenSnapshot);
    // Stack is now CRDT aware, we need to handle insertion via stack methods
    // But here we are accessing stack directly. 
    // Since Stack is refactored, we should use stack.insertAt or create a bulk insert method.
    // For now, we can iterate:
    if (toTop) {
        tokens.forEach(t => stack.insertAt(t, stack.size));
    } else {
        tokens.forEach(t => stack.insertAt(t, 0));
    }
    this.emit("space:returnToStack", { zone: zoneName, count: tokens.length });
    return tokens;
  }

  collectAllInto(stack: Stack | any, { includeEmpty = false } = {}): number {
    this._orderingState();
    if (stack.session === this.session && stack.session.state.stack) {
      assertStackOrdering(stack.session.state.stack);
    }
    const tokensToReturn: IToken[] = [];
    const zonesToClear: string[] = [];

    // Read phase
    for (const zoneName of this.zones) {
      const pile = this.zone(zoneName);
      if (!includeEmpty && pile.length === 0) continue;

      pile.forEach(p => tokensToReturn.push(p.tokenSnapshot));
      zonesToClear.push(zoneName);
    }

    if (tokensToReturn.length === 0) {
      this.emit("space:collectAllInto", { zones: 0 });
      return 0;
    }

    // Atomic write: clear zones and insert into stack in a single CRDT change
    // when both share the same Chronicle session
    const sameSession = stack.session === this.session;

    if (sameSession) {
      this.session.change("collect all to stack", (doc) => {
        // Clear zones
        if (doc.zones) {
          zonesToClear.forEach(z => doc.zones![z] = []);
        }
        zonesToClear.forEach(z => { doc.zoneRanks![z] = {}; });
        // Insert tokens into stack within the same change
        if (doc.stack && doc.stack.stack) {
          const ranks = doc.stack.stackRanks!;
          for (const t of tokensToReturn) {
            const sanitized = JSON.parse(JSON.stringify(t)) as IToken;
            sanitized._entryId = generateEntryId("stack");
            const current = orderedEntriesUnion(doc.stack.stack, doc.stack.resetEntries, ranks);
            const rank = rankForIndex(current, ranks, current.length);
            doc.stack.stack.push(sanitized);
            ranks[sanitized._entryId] = rank;
          }
        }
      });
    } else {
      // Different sessions: insert into stack first (fail-safe: duplicate > lost)
      tokensToReturn.forEach(t => stack.insertAt(t, stack.size));
      this.session.change("collect all to stack", (doc) => {
        if (doc.zones) {
          zonesToClear.forEach(z => doc.zones![z] = []);
        }
        zonesToClear.forEach(z => { doc.zoneRanks![z] = {}; });
      });
    }

    stack.shuffle();
    this.emit("space:collectAllInto", { zones: tokensToReturn.length });
    return tokensToReturn.length;
  }

  defineSpread(name: string, zones: SpreadZone[]): this {
    this.spreads[name] = zones;
    return this;
  }

  dealSpread(name: string, source: Stack | Source, { faceUp = true } = {}): void {
    const pattern = this.spreads[name];
    if (!pattern) throw new Error(`Spread "${name}" not defined.`);
    
    for (const zone of pattern) {
      const card = source.draw() as IToken | undefined;
      if (!card) break;
      this.place(zone.id, card, {
        x: zone.x ?? null,
        y: zone.y ?? null,
        faceUp,
        label: zone.label ?? zone.id
      });
    }
    this.emit("space:dealSpread", { name });
  }

  clearSpread(name: string): this {
    const pattern = this.spreads?.[name];
    if (!pattern) return this;
    this._orderingState();
    const ids = new Set(pattern.map(z => z.id));
    
    this.session.change(`clear spread ${name}`, (doc) => {
      if (!doc.zones) return;
      Object.keys(doc.zones).forEach(zone => {
        if (ids.has(zone)) doc.zones![zone] = [];
      });
      Object.keys(doc.zones).forEach(zone => {
        if (ids.has(zone)) doc.zoneRanks![zone] = {};
      });
    });
    this.emit("space:clearSpread", { name });
    return this;
  }
}
