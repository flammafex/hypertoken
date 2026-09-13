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
 * network/E2EEncryption.ts
 *
 * End-to-end encryption for peer-to-peer communication.
 * Uses Web Crypto API for ECDH key exchange and AES-GCM encryption. The
 * session key is currently derived directly by ECDH; HKDF is not used.
 *
 * Protocol:
 * 1. Each peer generates an ECDH key pair
 * 2. Peers exchange public keys via signaling
 * 3. Shared secret is derived using ECDH
 * 4. The ECDH result is used directly as the AES-GCM session key
 * 5. Messages are encrypted with AES-GCM
 */

import { Emitter } from "../core/events.js";

/**
 * Encryption configuration
 */
export interface E2EConfig {
  /** ECDH curve to use (default: P-256) */
  curve: "P-256" | "P-384" | "P-521";
  /** AES key length in bits (default: 256) */
  aesKeyLength: 128 | 192 | 256;
  /** Reserved HKDF context string; HKDF is currently unused */
  hkdfInfo: string;
}

export const DEFAULT_E2E_CONFIG: E2EConfig = {
  curve: "P-256",
  aesKeyLength: 256,
  hkdfInfo: "hypertoken-e2e-v1",
};

/**
 * Key exchange message sent between peers
 */
export interface KeyExchangeMessage {
  type: "key-exchange";
  publicKey: string; // Base64-encoded public key
  peerId: string;
}

/**
 * Encrypted message wrapper
 */
export interface EncryptedMessage {
  /** Initialization vector (base64) */
  iv: string;
  /** Encrypted data (base64) */
  data: string;
  /** Message authentication tag included in AES-GCM */
}

/**
 * Session state for a peer
 */
interface PeerSession {
  publicKey: CryptoKey;
  publicKeyData: string;
  sharedSecret: CryptoKey | null;
  sessionKey: CryptoKey | null;
  established: boolean;
}

interface PendingKeyExchange {
  publicKey: string;
  generation: number;
}

/**
 * E2EEncryption manages optional, application-level end-to-end encryption
 * between peers. It is not wired into generic Engine/CRDT synchronization.
 *
 * Events emitted:
 * - 'e2e:key-exchange' - Key exchange message to send
 * - 'e2e:session-established' - Session with peer established
 * - 'e2e:session-failed' - Session establishment failed
 * - 'e2e:error' - Encryption/decryption error
 */
export class E2EEncryption extends Emitter {
  private config: E2EConfig;
  private keyPair: CryptoKeyPair | null = null;
  private publicKeyExport: string | null = null;
  private sessions: Map<string, PeerSession> = new Map();
  private pendingKeys: Map<string, PendingKeyExchange> = new Map();
  private peerGenerations: Map<string, number> = new Map();
  private localPeerId: string | null = null;
  private keyPairGeneration = 0;

  constructor(config: Partial<E2EConfig> = {}) {
    super();
    this.config = { ...DEFAULT_E2E_CONFIG, ...config };
  }

  /**
   * Initialize encryption with local peer ID
   * Generates key pair for this session
   */
  async initialize(peerId: string): Promise<void> {
    if (typeof peerId !== "string" || peerId.trim().length === 0) {
      throw new Error("A non-empty local peer ID is required");
    }

    // Invalidate exchanges that may still be deriving with the previous key.
    const generation = ++this.keyPairGeneration;

    // Generate ECDH key pair
    const keyPair = await crypto.subtle.generateKey(
      {
        name: "ECDH",
        namedCurve: this.config.curve,
      },
      true, // extractable for export
      ["deriveKey", "deriveBits"]
    );

    // Export public key for sharing
    const publicKeyBuffer = await crypto.subtle.exportKey(
      "spki",
      keyPair.publicKey
    );
    const publicKeyExport = this.arrayBufferToBase64(publicKeyBuffer);

    // Web Crypto is asynchronous, so a newer initialize/reset may have
    // started while this key pair was being generated. Commit the identity and
    // its matching key material as one unit only when this generation is still
    // current. A stale operation must not leave a key pair/public-key mismatch.
    if (this.keyPairGeneration !== generation) return;
    this.localPeerId = peerId;
    this.keyPair = keyPair;
    this.publicKeyExport = publicKeyExport;
  }

  /**
   * Get the local public key for exchange
   */
  getPublicKey(): string | null {
    return this.publicKeyExport;
  }

  /**
   * Create a key exchange message to send to a peer
   */
  createKeyExchangeMessage(): KeyExchangeMessage | null {
    if (!this.publicKeyExport || !this.localPeerId) {
      return null;
    }

    return {
      type: "key-exchange",
      publicKey: this.publicKeyExport,
      peerId: this.localPeerId,
    };
  }

  /**
   * Handle a received key exchange message
   */
  async handleKeyExchange(
    message: KeyExchangeMessage,
    authoritativePeerId: string
  ): Promise<boolean> {
    const validation = this.validateKeyExchange(message, authoritativePeerId);
    if (!validation.ok) {
      const peerId = validation.peerId || authoritativePeerId;
      const error = new Error(validation.error);
      this.emit("e2e:session-failed", { peerId, error });
      return false;
    }

    const { peerId, publicKey } = validation;

    if (!this.keyPair) {
      const error = new Error("E2E encryption is not initialized");
      this.emit("e2e:session-failed", { peerId, error });
      return false;
    }

    const existing = this.sessions.get(peerId);
    if (existing) {
      if (existing.publicKeyData === publicKey) {
        return existing.established;
      }

      const error = new Error(`Refusing to replace the established key for ${peerId}`);
      this.emit("e2e:session-failed", { peerId, error });
      return false;
    }

    const pendingKey = this.pendingKeys.get(peerId);
    if (pendingKey) {
      if (pendingKey.publicKey === publicKey) return false;
      const error = new Error(`Refusing to replace the pending key for ${peerId}`);
      this.emit("e2e:session-failed", { peerId, error });
      return false;
    }

    const generation = this.peerGenerations.get(peerId) || 0;
    const keyPairGeneration = this.keyPairGeneration;
    const keyPair = this.keyPair;
    this.pendingKeys.set(peerId, { publicKey, generation });

    try {
      // Import the peer's public key
      const peerPublicKeyBuffer = this.base64ToArrayBuffer(publicKey);
      const peerPublicKey = await crypto.subtle.importKey(
        "spki",
        peerPublicKeyBuffer,
        {
          name: "ECDH",
          namedCurve: this.config.curve,
        },
        false,
        []
      );

      // Derive the AES-GCM session key directly using ECDH. HKDF is currently
      // unused; hkdfInfo remains part of the configuration for compatibility.
      const sharedSecret = await crypto.subtle.deriveKey(
        {
          name: "ECDH",
          public: peerPublicKey,
        },
        keyPair.privateKey,
        {
          name: "AES-GCM",
          length: this.config.aesKeyLength,
        },
        false,
        ["encrypt", "decrypt"]
      );

      const pending = this.pendingKeys.get(peerId);
      if (
        (this.peerGenerations.get(peerId) || 0) !== generation
        || this.keyPairGeneration !== keyPairGeneration
        || pending?.publicKey !== publicKey
        || pending.generation !== generation
        || this.keyPair !== keyPair
      ) {
        // The peer was removed or the local transport/key pair was reset while
        // Web Crypto was working. Do not resurrect this session.
        return false;
      }

      // Store session
      this.sessions.set(peerId, {
        publicKey: peerPublicKey,
        publicKeyData: publicKey,
        sharedSecret,
        sessionKey: sharedSecret, // Direct ECDH-derived AES-GCM key; no HKDF
        established: true,
      });

      this.emit("e2e:session-established", { peerId });
      return true;
    } catch (err) {
      const pending = this.pendingKeys.get(peerId);
      if (
        (this.peerGenerations.get(peerId) || 0) !== generation
        || this.keyPairGeneration !== keyPairGeneration
        || pending?.publicKey !== publicKey
        || pending.generation !== generation
      ) {
        return false;
      }
      console.error(`[E2E] Key exchange failed with ${peerId}:`, err);
      this.emit("e2e:session-failed", { peerId, error: err });
      return false;
    } finally {
      const pending = this.pendingKeys.get(peerId);
      if (pending?.publicKey === publicKey && pending.generation === generation) {
        this.pendingKeys.delete(peerId);
      }
    }
  }

  private validateKeyExchange(
    message: KeyExchangeMessage,
    authoritativePeerId: string
  ): { ok: true; peerId: string; publicKey: string } | { ok: false; peerId: string; error: string } {
    const claimed = message as Partial<KeyExchangeMessage> | null | undefined;
    const transportPeerId = typeof authoritativePeerId === "string"
      ? authoritativePeerId.trim()
      : "";

    if (!claimed || typeof claimed !== "object" || Array.isArray(claimed)) {
      return { ok: false, peerId: transportPeerId, error: "Invalid key-exchange frame" };
    }
    if (claimed.type !== "key-exchange") {
      return { ok: false, peerId: transportPeerId, error: "Invalid key-exchange frame type" };
    }
    if (transportPeerId.length === 0) {
      return { ok: false, peerId: "", error: "A non-empty authoritative peer ID is required" };
    }
    if (typeof claimed.peerId !== "string" || claimed.peerId.trim().length === 0) {
      return { ok: false, peerId: transportPeerId, error: "Key-exchange peer ID is empty" };
    }
    if (claimed.peerId !== authoritativePeerId) {
      return { ok: false, peerId: transportPeerId, error: "Key-exchange peer ID does not match the transport peer" };
    }
    if (typeof claimed.publicKey !== "string" || !this.isBase64(claimed.publicKey)) {
      return { ok: false, peerId: transportPeerId, error: "Key-exchange public key is not valid base64" };
    }

    return { ok: true, peerId: authoritativePeerId, publicKey: claimed.publicKey };
  }

  /**
   * Check if we have an established session with a peer
   */
  hasSession(peerId: string): boolean {
    const session = this.sessions.get(peerId);
    return session?.established ?? false;
  }

  /**
   * Get all peers with established sessions
   */
  getEstablishedPeers(): string[] {
    return Array.from(this.sessions.entries())
      .filter(([_, session]) => session.established)
      .map(([peerId]) => peerId);
  }

  /**
   * Encrypt a message for a specific peer
   */
  async encrypt(peerId: string, plaintext: Uint8Array): Promise<EncryptedMessage | null> {
    const session = this.sessions.get(peerId);
    if (!session?.sessionKey) {
      console.warn(`[E2E] No session with ${peerId}`);
      return null;
    }

    try {
      // Generate random IV
      const iv = crypto.getRandomValues(new Uint8Array(12));

      // Encrypt with AES-GCM
      const encryptedBuffer = await crypto.subtle.encrypt(
        {
          name: "AES-GCM",
          iv: iv as unknown as BufferSource,
        },
        session.sessionKey,
        plaintext as unknown as BufferSource
      );

      return {
        iv: this.arrayBufferToBase64(iv.buffer as ArrayBuffer),
        data: this.arrayBufferToBase64(encryptedBuffer),
      };
    } catch (err) {
      console.error(`[E2E] Encryption failed for ${peerId}:`, err);
      this.emit("e2e:error", { peerId, operation: "encrypt", error: err });
      return null;
    }
  }

  /**
   * Decrypt a message from a specific peer
   */
  async decrypt(peerId: string, encrypted: EncryptedMessage): Promise<Uint8Array | null> {
    const session = this.sessions.get(peerId);
    if (!session?.sessionKey) {
      console.warn(`[E2E] No session with ${peerId}`);
      return null;
    }

    try {
      const iv = this.base64ToArrayBuffer(encrypted.iv);
      const data = this.base64ToArrayBuffer(encrypted.data);

      const decryptedBuffer = await crypto.subtle.decrypt(
        {
          name: "AES-GCM",
          iv: new Uint8Array(iv),
        },
        session.sessionKey,
        data
      );

      return new Uint8Array(decryptedBuffer);
    } catch (err) {
      console.error(`[E2E] Decryption failed for ${peerId}:`, err);
      this.emit("e2e:error", { peerId, operation: "decrypt", error: err });
      return null;
    }
  }

  /**
   * Encrypt a string message
   */
  async encryptString(peerId: string, message: string): Promise<EncryptedMessage | null> {
    const encoder = new TextEncoder();
    return this.encrypt(peerId, encoder.encode(message));
  }

  /**
   * Decrypt to a string message
   */
  async decryptString(peerId: string, encrypted: EncryptedMessage): Promise<string | null> {
    const decrypted = await this.decrypt(peerId, encrypted);
    if (!decrypted) return null;

    const decoder = new TextDecoder();
    return decoder.decode(decrypted);
  }

  /**
   * Encrypt a JSON-serializable object
   */
  async encryptJSON(peerId: string, data: unknown): Promise<EncryptedMessage | null> {
    const json = JSON.stringify(data);
    return this.encryptString(peerId, json);
  }

  /**
   * Decrypt to a JSON object
   */
  async decryptJSON<T = unknown>(peerId: string, encrypted: EncryptedMessage): Promise<T | null> {
    const json = await this.decryptString(peerId, encrypted);
    if (!json) return null;

    try {
      return JSON.parse(json) as T;
    } catch {
      return null;
    }
  }

  /**
   * Remove a peer's session
   */
  removeSession(peerId: string): void {
    this.sessions.delete(peerId);
    this.pendingKeys.delete(peerId);
    this.peerGenerations.set(peerId, (this.peerGenerations.get(peerId) || 0) + 1);
  }

  /**
   * Clear all sessions (call on disconnect)
   */
  clearSessions(): void {
    const peerIds = new Set([...this.sessions.keys(), ...this.pendingKeys.keys()]);
    for (const peerId of peerIds) {
      this.peerGenerations.set(peerId, (this.peerGenerations.get(peerId) || 0) + 1);
    }
    this.sessions.clear();
    this.pendingKeys.clear();
  }

  /**
   * Reset encryption (new key pair, clear sessions)
   */
  async reset(): Promise<void> {
    const peerId = this.localPeerId;
    // Invalidate any initialize currently in flight, including one that has
    // not committed a local identity yet.
    this.keyPairGeneration++;
    this.clearSessions();
    if (peerId) {
      await this.initialize(peerId);
    }
  }

  /**
   * Get encryption statistics
   */
  getStats(): {
    initialized: boolean;
    sessionCount: number;
    establishedCount: number;
    curve: string;
    aesKeyLength: number;
  } {
    return {
      initialized: this.keyPair !== null,
      sessionCount: this.sessions.size,
      establishedCount: this.getEstablishedPeers().length,
      curve: this.config.curve,
      aesKeyLength: this.config.aesKeyLength,
    };
  }

  // --- Utility Methods ---

  private arrayBufferToBase64(buffer: ArrayBuffer): string {
    const bytes = new Uint8Array(buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i++) {
      binary += String.fromCharCode(bytes[i]);
    }
    return btoa(binary);
  }

  private base64ToArrayBuffer(base64: string): ArrayBuffer {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes.buffer;
  }

  private isBase64(value: string): boolean {
    if (value.length === 0 || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
      return false;
    }

    try {
      const decoded = atob(value);
      return decoded.length > 0 && btoa(decoded) === value;
    } catch {
      return false;
    }
  }
}

export default E2EEncryption;
