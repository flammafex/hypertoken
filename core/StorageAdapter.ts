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

/**
 * core/StorageAdapter.ts
 *
 * Storage adapter interface for persisting HyperToken game state.
 *
 * The Engine's Chronicle (Automerge CRDT) can be serialized to binary
 * (Uint8Array) or base64 string. A StorageAdapter provides a consistent
 * API for saving/loading this state to different backends:
 *
 * - IndexedDBAdapter (browser) — survives page refresh, works offline
 * - FilesystemAdapter (Node.js) — save to disk, resume across restarts
 * - MemoryAdapter (testing) — in-memory storage for tests
 *
 * Usage:
 *   import { FilesystemAdapter } from 'hypertoken-monorepo/storage/filesystem';
 *
 *   engine.useStorage(new FilesystemAdapter({ dir: './saves' }));
 *   await engine.persist('my-game');
 *   await engine.resume('my-game');
 */

/**
 * Metadata about a saved game.
 */
export interface SaveMetadata {
  /** Unique name for this save */
  name: string;
  /** Timestamp when saved (ms since epoch) */
  timestamp: number;
  /** Save format version written by the adapter */
  version: string;
  /** Optional description */
  description?: string;
  /** Size of the save data in bytes */
  size: number;
}

/**
 * A saved game state.
 */
export interface SavedGame {
  metadata: SaveMetadata;
  /** Base64-encoded Automerge document */
  data: string;
}

/**
 * Storage adapter interface for persisting game state.
 *
 * Implementations:
 * - IndexedDBAdapter (browser)
 * - FilesystemAdapter (Node.js)
 * - MemoryAdapter (testing)
 */
export interface StorageAdapter {
  /**
   * Save game state.
   * @param name - Unique name for this save
   * @param data - Base64-encoded Automerge document
   * @param description - Optional description
   */
  save(name: string, data: string, description?: string): Promise<void>;

  /**
   * Load game state.
   * @param name - Name of the save to load
   * @returns The saved game, or null if not found
   */
  load(name: string): Promise<SavedGame | null>;

  /**
   * Delete a saved game.
   * @param name - Name of the save to delete
   */
  delete(name: string): Promise<void>;

  /**
   * List all saved games.
   * @returns Array of save metadata, sorted by timestamp (newest first)
   */
  list(): Promise<SaveMetadata[]>;
}

/**
 * Save format version used by the built-in adapters, independent of the package version.
 */
export const STORAGE_VERSION = '1.0.0';
