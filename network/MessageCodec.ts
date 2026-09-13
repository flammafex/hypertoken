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
 * network/MessageCodec.ts
 *
 * Unified message encoding/decoding with:
 * - Binary protocol (MessagePack) for efficiency
 * - Optional compression for large payloads
 * - Backward-compatible JSON fallback
 *
 * Wire format (when binary):
 *   [flags: 1 byte][payload: N bytes]
 *
 * Flags byte:
 *   bit 0: compressed (1 = yes)
 *   bit 1: encrypted (reserved for E2E)
 *   bits 2-7: reserved
 */

import { encode as msgpackEncode, decode as msgpackDecode } from "@msgpack/msgpack";
import * as pako from "pako";

// ─────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────

export type CodecFormat = "json" | "msgpack";

export interface CompressionConfig {
  /** Enable compression (default: true) */
  enabled: boolean;
  /** Only compress if payload exceeds this size in bytes (default: 1024) */
  threshold: number;
  /** Compression level 1-9 (default: 6) */
  level: number;
}

export interface CodecConfig {
  /** Serialization format (default: 'msgpack') */
  format: CodecFormat;
  /** Compression settings */
  compression: CompressionConfig;
  /** Maximum decoded/inflated message size in bytes (default: 4 MiB). */
  maxDecodedBytes: number;
  /** Compatibility alias for maxDecodedBytes. */
  maxDecodedMessageBytes?: number;
}

export const DEFAULT_MAX_DECODED_BYTES = 4 * 1024 * 1024;

export const DEFAULT_COMPRESSION: CompressionConfig = {
  enabled: true,
  threshold: 1024,
  level: 6,
};

export const DEFAULT_CODEC_CONFIG: CodecConfig = {
  format: "msgpack",
  compression: DEFAULT_COMPRESSION,
  maxDecodedBytes: DEFAULT_MAX_DECODED_BYTES,
};

// Flags byte bit positions
const FLAG_COMPRESSED = 0x01;
const FLAG_ENCRYPTED = 0x02; // Reserved for E2E encryption

// ─────────────────────────────────────────────────────────────
// MessageCodec Class
// ─────────────────────────────────────────────────────────────

export class MessageCodec {
  private config: CodecConfig;

  constructor(config: Partial<CodecConfig> = {}) {
    this.config = {
      format: config.format ?? DEFAULT_CODEC_CONFIG.format,
      compression: {
        ...DEFAULT_COMPRESSION,
        ...config.compression,
      },
      maxDecodedBytes: Number.isFinite(config.maxDecodedMessageBytes ?? config.maxDecodedBytes)
        ? Math.max(1, Math.floor((config.maxDecodedMessageBytes ?? config.maxDecodedBytes) as number))
        : DEFAULT_MAX_DECODED_BYTES,
    };
  }

  /**
   * Get current codec configuration
   */
  getConfig(): CodecConfig {
    return { ...this.config };
  }

  /**
   * Encode a message for transmission
   *
   * @param message - Any JSON-serializable object
   * @returns Encoded data (Uint8Array for msgpack, string for JSON)
   */
  encode(message: unknown): Uint8Array | string {
    if (this.config.format === "json") {
      return this.encodeJSON(message);
    }
    return this.encodeBinary(message);
  }

  /**
   * Decode received data back to a message object
   *
   * @param data - Encoded data (Uint8Array, ArrayBuffer, or string)
   * @returns Decoded message object
   */
  decode(data: Uint8Array | ArrayBuffer | string): unknown {
    // Handle string input (JSON or base64-encoded binary)
    if (typeof data === "string") {
      return this.decodeJSON(data);
    }

    // Convert ArrayBuffer to Uint8Array if needed
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;

    // Try to detect format from content
    // JSON starts with '{' (0x7b) or '[' (0x5b)
    if (bytes.length > 0 && (bytes[0] === 0x7b || bytes[0] === 0x5b)) {
      if (bytes.byteLength > this.config.maxDecodedBytes) {
        throw new Error("MessageCodec: JSON message exceeds decoded size limit");
      }
      const str = new TextDecoder().decode(bytes);
      return this.decodeJSON(str);
    }

    return this.decodeBinary(bytes);
  }

  /**
   * Check if data appears to be binary encoded
   */
  isBinaryEncoded(data: Uint8Array | ArrayBuffer | string): boolean {
    if (typeof data === "string") {
      return false;
    }
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    // JSON starts with '{' or '['
    return bytes.length > 0 && bytes[0] !== 0x7b && bytes[0] !== 0x5b;
  }

  // ─────────────────────────────────────────────────────────────
  // JSON Encoding (fallback/compatibility)
  // ─────────────────────────────────────────────────────────────

  private encodeJSON(message: unknown): string {
    const encoded = JSON.stringify(message);
    if (new TextEncoder().encode(encoded).byteLength > this.config.maxDecodedBytes) {
      throw new Error("MessageCodec: JSON message exceeds decoded size limit");
    }
    return encoded;
  }

  private decodeJSON(data: string): unknown {
    if (new TextEncoder().encode(data).byteLength > this.config.maxDecodedBytes) {
      throw new Error("MessageCodec: JSON message exceeds decoded size limit");
    }
    return JSON.parse(data);
  }

  // ─────────────────────────────────────────────────────────────
  // Binary Encoding (MessagePack + Compression)
  // ─────────────────────────────────────────────────────────────

  private encodeBinary(message: unknown): Uint8Array {
    // First encode with MessagePack
    let payload = msgpackEncode(message);
    if (payload.byteLength > this.config.maxDecodedBytes) {
      throw new Error("MessageCodec: Message exceeds decoded size limit");
    }
    let flags = 0;

    // Apply compression if enabled and payload exceeds threshold
    if (
      this.config.compression.enabled &&
      payload.length > this.config.compression.threshold
    ) {
      const compressed = pako.deflate(payload, {
        level: this.config.compression.level as 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9,
      });

      // Only use compression if it actually reduces size
      if (compressed.length < payload.length) {
        payload = compressed;
        flags |= FLAG_COMPRESSED;
      }
    }

    // Prepend flags byte
    const result = new Uint8Array(1 + payload.length);
    result[0] = flags;
    result.set(payload, 1);

    return result;
  }

  private decodeBinary(data: Uint8Array): unknown {
    if (data.length < 1) {
      throw new Error("MessageCodec: Empty binary data");
    }

    const flags = data[0];
    // Reject all unsupported flags before doing any decompression.  In
    // particular, the encrypted bit is reserved and must never reach pako.
    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new Error("MessageCodec: Encryption not yet implemented");
    }
    if ((flags & ~(FLAG_COMPRESSED | FLAG_ENCRYPTED)) !== 0) {
      throw new Error("MessageCodec: Unknown flags");
    }

    let payload = data.subarray(1);
    if (payload.byteLength > this.config.maxDecodedBytes && !(flags & FLAG_COMPRESSED)) {
      throw new Error("MessageCodec: Message exceeds decoded size limit");
    }

    // Decompress if needed
    if (flags & FLAG_COMPRESSED) {
      const chunks: Uint8Array[] = [];
      let retained = 0;
      const inflater = new pako.Inflate({ chunkSize: 16 * 1024 });
      inflater.onData = (chunk: Uint8Array): void => {
        retained += chunk.byteLength;
        if (retained > this.config.maxDecodedBytes) {
          throw new Error("MessageCodec: Inflated message exceeds decoded size limit");
        }
        chunks.push(chunk);
      };
      try {
        inflater.push(payload, true);
      } catch (error) {
        if (error instanceof Error && error.message.includes("decoded size limit")) throw error;
        throw new Error("MessageCodec: Invalid compressed data");
      }
      if (inflater.err) {
        throw new Error(`MessageCodec: Invalid compressed data (${inflater.msg || "inflate failed"})`);
      }
      payload = new Uint8Array(retained);
      let offset = 0;
      for (const chunk of chunks) {
        payload.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }

    // Decode MessagePack
    return msgpackDecode(payload);
  }

  // ─────────────────────────────────────────────────────────────
  // Static Utilities
  // ─────────────────────────────────────────────────────────────

  /**
   * Create a codec with JSON format (for compatibility)
   */
  static json(): MessageCodec {
    return new MessageCodec({ format: "json" });
  }
}

// ─────────────────────────────────────────────────────────────
// Shared Instance
// ─────────────────────────────────────────────────────────────

/**
 * Default shared codec instance
 * Uses MessagePack with compression enabled
 */
export const defaultCodec = new MessageCodec();

/**
 * JSON-only codec for backward compatibility
 */
export const jsonCodec = MessageCodec.json();

export default MessageCodec;
