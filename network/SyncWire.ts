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

import { Buffer } from "node:buffer";
import { MessageCodec } from "./MessageCodec.js";

export const DEFAULT_MAX_SYNC_FRAME_BYTES = 4 * 1024 * 1024;

export interface SyncWireEnvelope {
  readonly version: 1;
  readonly kind: "sync";
  readonly data: string;
}

export function encodeSyncEnvelope(
  frame: Uint8Array,
  _codec: MessageCodec,
  maxFrameBytes = DEFAULT_MAX_SYNC_FRAME_BYTES,
): SyncWireEnvelope {
  if (!(frame instanceof Uint8Array) || frame.byteLength === 0) {
    throw new Error("Sync envelope requires a non-empty Uint8Array");
  }
  if (frame.byteLength > maxFrameBytes) {
    throw new Error("Sync envelope exceeds frame size limit");
  }
  return {
    version: 1,
    kind: "sync",
    data: Buffer.from(frame).toString("base64"),
  };
}

function decodeStrictBase64(value: unknown, maxFrameBytes: number): Uint8Array | null {
  if (typeof value !== "string" || value.length === 0 || value.length % 4 !== 0) return null;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return null;
  const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
  const decodedLength = (value.length / 4) * 3 - padding;
  if (decodedLength <= 0 || decodedLength > maxFrameBytes) return null;
  const bytes = Buffer.from(value, "base64");
  if (bytes.length === 0 || bytes.toString("base64") !== value) return null;
  return new Uint8Array(bytes);
}

/** Validate the V1 envelope and normalize its data to bytes. */
export function decodeSyncEnvelope(
  value: unknown,
  maxFrameBytes = DEFAULT_MAX_SYNC_FRAME_BYTES,
): Uint8Array | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const envelope = value as Record<string, unknown>;
  if (envelope.version !== 1 || envelope.kind !== "sync") return null;
  if (typeof envelope.data === "string") return decodeStrictBase64(envelope.data, maxFrameBytes);
  if (envelope.data instanceof Uint8Array && envelope.data.byteLength > 0) {
    if (envelope.data.byteLength > maxFrameBytes) return null;
    return new Uint8Array(envelope.data);
  }
  return null;
}
