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
 * core/order.ts
 *
 * Ordered containers keep membership in an Automerge list and ordering in a
 * sidecar map.  Reordering therefore changes scalar map entries instead of
 * replacing the list object (which would make a concurrent list edit lose).
 */
import { generateId } from "./crypto.js";

export interface OrderedEntry {
  _entryId?: string;
  _sourceStackId?: string;
  id?: string;
}

export type RankMap = Record<string, number>;
export type KeyedEntries<T extends OrderedEntry = OrderedEntry> = Record<string, T>;

export const ORDERING_VERSION = 1;
export const ORDERING_MIGRATION_REQUIRED_ERROR =
  "Container ordering metadata is missing; run Engine.migrateLegacyContainers() before using ordered operations.";
export const ORDERING_CORRUPTION_ERROR =
  "Container ordering metadata is corrupt or incomplete; migration cannot continue.";

export class OrderingMigrationRequiredError extends Error {
  constructor() {
    super(ORDERING_MIGRATION_REQUIRED_ERROR);
    this.name = "OrderingMigrationRequiredError";
  }
}

export class OrderingCorruptionError extends Error {
  constructor(detail?: string) {
    super(detail ? `${ORDERING_CORRUPTION_ERROR} ${detail}` : ORDERING_CORRUPTION_ERROR);
    this.name = "OrderingCorruptionError";
  }
}

export function orderedEntryId(entry: OrderedEntry, index = 0): string {
  return entry._entryId ?? entry.id ?? `legacy-${index}`;
}

export function generateEntryId(prefix: string): string {
  return `${prefix}-${generateId()}`;
}

/**
 * Return entries in logical order.  Old documents have no rank map, so their
 * physical list order remains the fallback.  Entries without a rank in a
 * partially migrated document are kept after ranked entries in physical order.
 */
export function orderedEntries<T extends OrderedEntry>(
  entries: readonly T[],
  ranks?: RankMap,
): T[] {
  const result = Array.from(entries);
  if (!ranks) return result;

  const rankKeys = Object.keys(ranks);
  if (rankKeys.length === 0) return result;

  return result
    .map((entry, index) => ({ entry, index, id: orderedEntryId(entry, index) }))
    .sort((a, b) => {
      const ar = ranks[a.id];
      const br = ranks[b.id];
      const ah = typeof ar === "number" && Number.isFinite(ar);
      const bh = typeof br === "number" && Number.isFinite(br);

      if (ah && bh && ar !== br) return ar - br;
      if (ah !== bh) return ah ? -1 : 1;
      if (a.id !== b.id) return a.id < b.id ? -1 : 1;
      return a.index - b.index;
    })
    .map(item => item.entry);
}

/**
 * Return a rank-ordered union of ordinary list members and keyed members.
 * Automerge map proxies are traversed by key rather than Object.values().
 * Ordinary members win when the same entry identity appears in both stores.
 */
export function orderedEntriesUnion<T extends OrderedEntry>(
  ordinary: readonly T[],
  keyed?: KeyedEntries<T>,
  ranks?: RankMap,
): T[] {
  const all = Array.from(ordinary);
  const seen = new Set<string>();
  for (const entry of all) seen.add(orderedEntryId(entry));
  if (keyed) {
    for (const key of Object.keys(keyed)) {
      const entry = keyed[key];
      if (!entry) continue;
      const id = orderedEntryId(entry);
      if (seen.has(id)) continue;
      seen.add(id);
      all.push(entry);
    }
  }
  return orderedEntries(all, ranks);
}

function entriesIncludingKeyed<T extends OrderedEntry>(
  ordinary: readonly T[],
  keyed?: KeyedEntries<T>,
): T[] {
  const all = Array.from(ordinary);
  if (!keyed) return all;
  for (const key of Object.keys(keyed)) {
    const entry = keyed[key];
    if (entry) all.push(entry);
  }
  return all;
}

export function rankForIndex<T extends OrderedEntry>(
  ordered: readonly T[],
  ranks: RankMap,
  index: number,
): number {
  if (ordered.length === 0) return 0;

  const before = index > 0 ? ranks[orderedEntryId(ordered[index - 1], index - 1)] : undefined;
  const after = index < ordered.length ? ranks[orderedEntryId(ordered[index], index)] : undefined;
  const hasBefore = typeof before === "number" && Number.isFinite(before);
  const hasAfter = typeof after === "number" && Number.isFinite(after);

  if (!hasBefore && !hasAfter) return index;
  if (!hasBefore) return (after as number) - 1;
  if (!hasAfter) return (before as number) + 1;
  if ((after as number) > (before as number)) {
    return (before as number) + ((after as number) - (before as number)) / 2;
  }

  // Concurrent shuffles can produce equal ranks.  The stable identity tie
  // breaker still converges; this scalar keeps the new entry adjacent.
  return (before as number) + 0.5;
}

export function deleteRanks(ranks: RankMap, ids: readonly string[]): void {
  for (const id of ids) delete ranks[id];
}

export function findEntryIndex<T extends OrderedEntry>(entries: readonly T[], id: string): number {
  return entries.findIndex((entry, index) => orderedEntryId(entry, index) === id);
}

function requireVersion(actual: unknown, container: string): void {
  if (actual === undefined || actual === null) throw new OrderingMigrationRequiredError();
  if (actual !== ORDERING_VERSION) {
    throw new OrderingCorruptionError(`${container} ordering version must be ${ORDERING_VERSION}.`);
  }
}

function requireRankedEntries(
  entries: unknown,
  ranks: unknown,
  identity: (entry: any) => unknown,
  container: string,
): void {
  if (!Array.isArray(entries) || !ranks || typeof ranks !== "object" || Array.isArray(ranks)) {
    throw new OrderingCorruptionError(`${container} ordering sidecar is missing.`);
  }

  const seen = new Set<string>();
  for (const entry of entries) {
    const id = identity(entry);
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) {
      throw new OrderingCorruptionError(`${container} contains a missing or colliding entry identity.`);
    }
    seen.add(id);
    const rank = (ranks as Record<string, unknown>)[id];
    if (typeof rank !== "number" || !Number.isFinite(rank)) {
      throw new OrderingCorruptionError(`${container} is missing a rank for entry ${id}.`);
    }
  }
}

export function assertStackOrdering(state: any): void {
  requireVersion(state?.orderingVersion, "Stack");
  if (state?.resetEntries !== undefined &&
      (!state.resetEntries || typeof state.resetEntries !== "object" || Array.isArray(state.resetEntries))) {
    throw new OrderingCorruptionError("Stack reset-entry map is invalid.");
  }
  const members = entriesIncludingKeyed(state?.stack ?? [], state?.resetEntries);
  requireRankedEntries(members, state?.stackRanks, entry => entry?._entryId, "Stack");
}

export function assertSourceOrdering(state: any): void {
  requireVersion(state?.orderingVersion, "Source");
  if (!Array.isArray(state?.stackIds) || state.stackIds.length === 0 && state.tokens?.length > 0) {
    throw new OrderingCorruptionError("Source stack bindings are missing.");
  }
  const stackIds = new Set<string>();
  for (const stackId of state.stackIds) {
    if (typeof stackId !== "string" || stackId.length === 0 || stackIds.has(stackId)) {
      throw new OrderingCorruptionError("Source stack IDs are missing or colliding.");
    }
    stackIds.add(stackId);
  }
  if (state?.resetEntries !== undefined &&
      (!state.resetEntries || typeof state.resetEntries !== "object" || Array.isArray(state.resetEntries))) {
    throw new OrderingCorruptionError("Source reset-entry map is invalid.");
  }
  const activeResetEntries: KeyedEntries = {};
  for (const stackId of state.stackIds) {
    const child = state.resetEntries?.[stackId];
    if (child === undefined) continue;
    if (!child || typeof child !== "object" || Array.isArray(child)) {
      throw new OrderingCorruptionError("Source reset-entry child map is invalid.");
    }
    for (const entryId of Object.keys(child)) {
      const entry = child[entryId];
      if (!entry || entry._entryId !== entryId || entry._sourceStackId !== stackId) {
        throw new OrderingCorruptionError("Source reset-entry identity or binding is invalid.");
      }
      activeResetEntries[entryId] = entry;
    }
  }
  const members = entriesIncludingKeyed(state?.tokens ?? [], activeResetEntries);
  requireRankedEntries(members, state?.tokenRanks, entry => entry?._entryId, "Source");
  const entryIds = new Set<string>();
  for (const entry of members) {
    if (typeof entry._sourceStackId !== "string" || !stackIds.has(entry._sourceStackId)) {
      throw new OrderingCorruptionError("Source contains an entry without a valid stack binding.");
    }
    const entryId = entry._entryId;
    if (typeof entryId !== "string") {
      throw new OrderingCorruptionError("Source contains an entry without an identity.");
    }
    if (entryIds.has(entryId)) throw new OrderingCorruptionError("Source entry identities collide.");
    entryIds.add(entryId);
  }
}

export function assertSpaceOrdering(state: any): void {
  requireVersion(state?.zoneOrderingVersion, "Space");
  // A freshly initialized empty Space has its marker and empty sidecar before
  // its first zone is created. Any populated sidecar without the zone map is
  // corrupt, while an existing zone map must be fully represented below.
  if (!state.zones) {
    if (!state.zoneRanks || Object.keys(state.zoneRanks).length === 0) return;
    throw new OrderingCorruptionError("Space zones are missing.");
  }
  if (typeof state.zones !== "object") {
    throw new OrderingCorruptionError("Space zones are not a map.");
  }
  if (!state?.zoneRanks || typeof state.zoneRanks !== "object") {
    throw new OrderingCorruptionError("Space ordering sidecar is missing.");
  }
  for (const zoneName of Object.keys(state.zones)) {
    if (zoneName.startsWith("_lock:")) continue;
    requireRankedEntries(
      state.zones[zoneName],
      state.zoneRanks[zoneName],
      entry => entry?.id,
      `Space zone ${zoneName}`,
    );
  }
}

function canonicalize(value: unknown): unknown {
  if (value === null || typeof value !== "object") return value;
  if (value instanceof Set) {
    return Array.from(value).map(item => canonicalize(item)).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  }
  if (Array.isArray(value)) return value.map(item => canonicalize(item));
  const object = value as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(object).sort()) {
    if (key === "_entryId" || key === "_sourceStackId") continue;
    result[key] = canonicalize(object[key]);
  }
  return result;
}

function hashPart(input: string, seed: number): string {
  let hash = seed >>> 0;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** Stable fingerprint used only by the explicit legacy migration. */
export function canonicalContentFingerprint(value: unknown): string {
  const serialized = JSON.stringify(canonicalize(value));
  return `${hashPart(serialized, 0x811c9dc5)}${hashPart(serialized, 0x9e3779b9)}`;
}

export function deterministicLegacyId(prefix: string, fingerprint: string, occurrence: number): string {
  return `legacy:${prefix}:${fingerprint}:${occurrence}`;
}
