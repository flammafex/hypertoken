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
 * core/storage/FilesystemAdapter.ts
 *
 * Filesystem storage adapter for Node.js.
 * Saves game state as JSON files in a directory.
 */
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { randomUUID } from "crypto";
import { join } from "path";
import type { StorageAdapter, SavedGame, SaveMetadata } from "../StorageAdapter.js";
import { STORAGE_VERSION } from "../StorageAdapter.js";

export interface FilesystemAdapterOptions {
  /** Directory for save files (default: './saves') */
  dir?: string;
}

function assertSafeSaveName(name: string): void {
  if (
    typeof name !== "string" ||
    name.length === 0 ||
    name === "." ||
    name === ".." ||
    /[\\/]/.test(name) ||
    name.includes("\0")
  ) {
    throw new Error(`Invalid save name: ${String(name)}`);
  }
}

function isSavedGame(value: unknown): value is SavedGame {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const saved = value as Partial<SavedGame>;
  const metadata = saved.metadata;
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata)) return false;

  const typedMetadata = metadata as Partial<SaveMetadata>;
  return (
    typeof saved.data === "string" &&
    typeof typedMetadata.name === "string" &&
    typedMetadata.name.length > 0 &&
    typedMetadata.name !== "." &&
    typedMetadata.name !== ".." &&
    !/[\\/\0]/.test(typedMetadata.name) &&
    typeof typedMetadata.timestamp === "number" &&
    Number.isFinite(typedMetadata.timestamp) &&
    typeof typedMetadata.version === "string" &&
    typeof typedMetadata.size === "number" &&
    Number.isFinite(typedMetadata.size) &&
    typedMetadata.size >= 0 &&
    (typedMetadata.description === undefined || typeof typedMetadata.description === "string")
  );
}

export class FilesystemAdapter implements StorageAdapter {
  private dir: string;

  constructor(options: FilesystemAdapterOptions = {}) {
    this.dir = options.dir ?? "./saves";
    // Ensure directory exists
    if (!existsSync(this.dir)) {
      mkdirSync(this.dir, { recursive: true });
    }
  }

  async save(name: string, data: string, description?: string): Promise<void> {
    assertSafeSaveName(name);

    const metadata: SaveMetadata = {
      name,
      timestamp: Date.now(),
      version: STORAGE_VERSION,
      description,
      size: data.length,
    };

    const savedGame: SavedGame = { metadata, data };
    const filepath = join(this.dir, `${name}.json`);
    const temporaryPath = join(this.dir, `.${name}.${randomUUID()}.tmp`);
    let fileDescriptor: number | undefined;
    let temporaryCreated = false;

    try {
      // Create the temporary file exclusively, then replace the destination
      // with a same-directory rename so readers never observe a partial JSON.
      fileDescriptor = openSync(temporaryPath, "wx");
      temporaryCreated = true;
      writeFileSync(fileDescriptor, JSON.stringify(savedGame), "utf-8");
      closeSync(fileDescriptor);
      fileDescriptor = undefined;
      renameSync(temporaryPath, filepath);
    } catch (error) {
      if (fileDescriptor !== undefined) {
        try {
          closeSync(fileDescriptor);
        } catch {
          // Preserve the original write/rename error.
        }
      }
      if (temporaryCreated) {
        try {
          unlinkSync(temporaryPath);
        } catch {
          // The temporary file may already have been removed.
        }
      }
      throw error;
    }
  }

  async load(name: string): Promise<SavedGame | null> {
    assertSafeSaveName(name);
    const filepath = join(this.dir, `${name}.json`);
    if (!existsSync(filepath)) return null;

    const raw = readFileSync(filepath, "utf-8");
    return JSON.parse(raw) as SavedGame;
  }

  async delete(name: string): Promise<void> {
    assertSafeSaveName(name);
    const filepath = join(this.dir, `${name}.json`);
    if (existsSync(filepath)) {
      unlinkSync(filepath);
    }
  }

  async list(): Promise<SaveMetadata[]> {
    if (!existsSync(this.dir)) return [];

    const files = readdirSync(this.dir);
    const saves: SaveMetadata[] = [];

    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      try {
        const raw = readFileSync(join(this.dir, file), "utf-8");
        const saved: unknown = JSON.parse(raw);
        if (isSavedGame(saved)) saves.push(saved.metadata);
      } catch {
        // Skip corrupted files
      }
    }

    saves.sort((a, b) => b.timestamp - a.timestamp);
    return saves;
  }
}
