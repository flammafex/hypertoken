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
 * network/PeerConnection.ts
 * Robust handling for both Node (ws) and Browser (WebSocket) environments.
 *
 * This is network transport infrastructure for P2P engine synchronization.
 * Includes automatic reconnection with exponential backoff.
 */
import { Emitter } from "../core/events.js";
import { Engine } from "../engine/Engine.js";
import { MessageCodec, CodecConfig, jsonCodec } from "./MessageCodec.js";
import type { SyncPeerRef, SyncTransport, SyncPeerListener, SyncFrameListener } from "../core/SyncTransport.js";
import { createSyncPeerRef } from "../core/SyncTransport.js";
import { decodeSyncEnvelope, encodeSyncEnvelope } from "./SyncWire.js";
import * as Ws from "ws";

const DEFAULT_MAX_RAW_MESSAGE_BYTES = 1024 * 1024;
const MAX_PEER_ID_LENGTH = 128;

// Message Types
export interface NetworkMessage {
  type: string;
  payload?: any;
  targetPeerId?: string;
  fromPeerId?: string;
}

/**
 * Connection state machine
 */
export enum ConnectionState {
  Disconnected = "disconnected",
  Connecting = "connecting",
  Connected = "connected",
  Reconnecting = "reconnecting",
}

/**
 * Reconnection configuration
 */
export interface ReconnectConfig {
  /** Enable auto-reconnect (default: true) */
  enabled: boolean;
  /** Initial delay in ms (default: 1000) */
  initialDelay: number;
  /** Maximum delay in ms (default: 30000) */
  maxDelay: number;
  /** Backoff multiplier (default: 2) */
  multiplier: number;
  /** Maximum reconnection attempts (default: Infinity) */
  maxAttempts: number;
  /** Add random jitter to delays (default: true) */
  jitter: boolean;
}

export const DEFAULT_RECONNECT_CONFIG: ReconnectConfig = {
  enabled: true,
  initialDelay: 1000,
  maxDelay: 30000,
  multiplier: 2,
  maxAttempts: Infinity,
  jitter: true,
};

export interface PeerConnectionOptions {
  /** Message codec configuration (default: JSON for compatibility) */
  codec?: MessageCodec | Partial<CodecConfig>;
  /** Use binary WebSocket mode when codec supports it */
  binaryMode?: boolean;
  /** Reconnection configuration */
  reconnect?: Partial<ReconnectConfig> | false;
  /** Maximum messages to buffer during reconnection (default: 100) */
  messageBufferSize?: number;
  /** Obtain a fresh relay admission credential for each socket open. */
  getAdmissionCredential?: () => Promise<unknown>;
  /** Maximum raw inbound WebSocket message size (default: 1 MiB). */
  maxRawMessageBytes?: number;
  /** Compatibility alias for maxRawMessageBytes. */
  maxMessageBytes?: number;
}

/**
 * PeerConnection manages a WebSocket connection with automatic reconnection
 *
 * Events emitted:
 * - 'net:connected' - Initial connection established
 * - 'net:ready' - Received peerId from server
 * - 'net:disconnected' - Connection lost (may reconnect)
 * - 'net:reconnecting' - Starting reconnection attempt
 * - 'net:reconnected' - Successfully reconnected
 * - 'net:error' - Connection error
 * - 'net:peer:connected' - A peer joined
 * - 'net:peer:disconnected' - A peer left
 * - 'net:message' - Received an application message (sync uses SyncTransport)
 */
export class PeerConnection extends Emitter implements SyncTransport {
  url: string;
  engine: Engine | null;
  socket: WebSocket | null;
  connected: boolean;

  peerId: string | null = null;
  peers: Set<string> = new Set();

  private codec: MessageCodec;
  private binaryMode: boolean;

  // Reconnection state
  private reconnectConfig: ReconnectConfig;
  private connectionState: ConnectionState = ConnectionState.Disconnected;
  private reconnectAttempts: number = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private intentionalClose: boolean = false;
  private messageBuffer: Array<Partial<NetworkMessage>> = [];
  private messageBufferSize: number;
  private readonly getAdmissionCredential?: () => Promise<unknown>;
  private readonly maxRawMessageBytes: number;
  private socketGeneration = 0;
  private welcomeGeneration: number | null = null;
  private admissionPendingSocket: WebSocket | null = null;
  private admissionCredentialSentSocket: WebSocket | null = null;
  private admissionWasReconnecting = false;
  private admissionQueuedMessages: NetworkMessage[] = [];
  private readonly syncPeers = new Map<string, SyncPeerRef>();
  private readonly syncPeerIds = new Map<SyncPeerRef, string>();
  private readonly syncOpenListeners = new Set<SyncPeerListener>();
  private readonly syncCloseListeners = new Set<SyncPeerListener>();
  private readonly syncFrameListeners = new Set<SyncFrameListener>();

  constructor(
    url: string,
    engine: Engine | null = null,
    options: PeerConnectionOptions = {}
  ) {
    super();
    this.url = url;
    this.engine = engine;
    this.socket = null;
    this.connected = false;

    // Setup codec (default to JSON for backward compatibility)
    if (options.codec instanceof MessageCodec) {
      this.codec = options.codec;
    } else if (options.codec) {
      this.codec = new MessageCodec(options.codec);
    } else {
      this.codec = jsonCodec;
    }

    this.binaryMode = options.binaryMode ?? this.codec.getConfig().format === "msgpack";

    // Setup reconnection config
    if (options.reconnect === false) {
      this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, enabled: false };
    } else {
      this.reconnectConfig = { ...DEFAULT_RECONNECT_CONFIG, ...options.reconnect };
    }

    this.messageBufferSize = options.messageBufferSize ?? 100;
    this.getAdmissionCredential = options.getAdmissionCredential;
    const maxRawMessageBytes = options.maxRawMessageBytes ?? options.maxMessageBytes;
    this.maxRawMessageBytes = Number.isFinite(maxRawMessageBytes)
      ? Math.max(1, Math.floor(maxRawMessageBytes as number))
      : DEFAULT_MAX_RAW_MESSAGE_BYTES;
  }

  /**
   * Get current connection state
   */
  getConnectionState(): ConnectionState {
    return this.connectionState;
  }

  connect(): void {
    if (
      this.connectionState === ConnectionState.Connecting ||
      this.connectionState === ConnectionState.Connected ||
      (this.socket && (this.socket.readyState === 0 || this.socket.readyState === 1))
    ) return;
    this.intentionalClose = false;
    this._connect();
  }

  /**
   * Internal connect implementation
   */
  private _connect(): void {
    // Cancel any pending reconnection
    this._cancelReconnect();

    this.connectionState = this.reconnectAttempts > 0
      ? ConnectionState.Reconnecting
      : ConnectionState.Connecting;

    // Check for Node's 'ws' constructor (Ws.WebSocket) first, otherwise fall back to browser global
    const WS = typeof Ws.WebSocket !== "undefined" ? Ws.WebSocket : (global as any).WebSocket;

    let socket: WebSocket;
    try {
      socket = new WS(this.url);
    } catch (err) {
      console.error("[PeerConnection] Failed to create WebSocket:", err);
      this._scheduleReconnect();
      return;
    }

    this.socket = socket;
    const generation = ++this.socketGeneration;
    this.welcomeGeneration = null;

    // Set binary type for ArrayBuffer handling
    if (this.binaryMode && socket.binaryType !== undefined) {
      socket.binaryType = "arraybuffer";
    }

    // Use standard 'on' pattern if available (Node/ws), fall back to addEventListener (Browser)
    if (typeof (socket as any).on === "function") {
      (socket as any).on("open", () => this._onOpen(socket, generation));
      (socket as any).on("message", (data: any) => this._handleMessageData(data, socket, generation));
      (socket as any).on("close", (code: number, reason: string) => this._onClose(socket, generation, code, reason));
      (socket as any).on("error", (err: any) => this._onError(socket, generation, err));
    } else {
      socket.addEventListener("open", () => this._onOpen(socket, generation));
      socket.addEventListener("message", (ev: any) => this._handleMessageEvent(ev, socket, generation));
      socket.addEventListener("close", (ev: CloseEvent) => this._onClose(socket, generation, ev.code, ev.reason));
      socket.addEventListener("error", (err: any) => this._onError(socket, generation, err));
    }
  }

  /**
   * Disconnect and don't reconnect
   */
  disconnect(): void {
    this.intentionalClose = true;
    this._cancelReconnect();
    this.admissionPendingSocket = null;
    this.admissionCredentialSentSocket = null;
    this.admissionWasReconnecting = false;
    this.admissionQueuedMessages = [];
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this._closeAllSyncPeers();
    this.peers.clear();
    if (socket) socket.close(1000, "Client disconnect");
    this.connectionState = ConnectionState.Disconnected;
  }

  sendToPeer(targetPeerId: string, payload: any): void {
    this._send({ type: "p2p", targetPeerId, payload });
  }

  onSyncPeerOpen(listener: SyncPeerListener): () => void {
    this.syncOpenListeners.add(listener);
    return () => this.syncOpenListeners.delete(listener);
  }

  onSyncPeerClose(listener: SyncPeerListener): () => void {
    this.syncCloseListeners.add(listener);
    return () => this.syncCloseListeners.delete(listener);
  }

  onSyncFrame(listener: SyncFrameListener): () => void {
    this.syncFrameListeners.add(listener);
    return () => this.syncFrameListeners.delete(listener);
  }

  sendSync(peer: SyncPeerRef, frame: Uint8Array): boolean {
    const peerId = this.syncPeerIds.get(peer);
    if (!peerId) return false;
    const payload = encodeSyncEnvelope(frame, this.codec);
    return this._send({ type: "p2p", targetPeerId: peerId, payload }, false);
  }

  /** Used by HybridPeerManager to encode the same wire format on WebRTC. */
  getSyncCodec(): MessageCodec {
    return this.codec;
  }

  getSyncPeerRef(peerId: string): SyncPeerRef | undefined {
    return this.syncPeers.get(peerId);
  }

  broadcast(type: string, payload: any = {}): void {
    this._send({ type, payload });
  }

  private _send(msg: Partial<NetworkMessage>, buffer = true): boolean {
    // Buffer messages during reconnection
    if (buffer && this.connectionState === ConnectionState.Reconnecting) {
      if (this.messageBuffer.length < this.messageBufferSize) {
        this.messageBuffer.push(msg);
      }
      return false;
    }

    if (!this.socket || this.socket.readyState !== 1) return false;
    if (this.admissionPendingSocket === this.socket) return false;

    try {
      const encoded = this.codec.encode(msg);
      this.socket.send(encoded);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Flush buffered messages after reconnection
   */
  private _flushMessageBuffer(): void {
    const buffered = this.messageBuffer.splice(0);
    for (const msg of buffered) {
      this._send(msg);
    }
  }

  // --- Event Handlers ---

  private _onOpen(socket: WebSocket, generation: number): void {
    if (!this._isCurrentSocket(socket, generation)) return;
    void this._completeOpen(socket, generation);
  }

  private async _completeOpen(socket: WebSocket, generation: number): Promise<void> {
    if (!this._isCurrentSocket(socket, generation)) return;
    const wasReconnecting = this.connectionState === ConnectionState.Reconnecting;

    if (this.getAdmissionCredential) {
      this.admissionPendingSocket = socket;
      this.admissionWasReconnecting = wasReconnecting;
      try {
        const credential = await this.getAdmissionCredential();
        if (!this._isCurrentSocket(socket, generation) || socket.readyState !== 1) return;
        socket.send(this.codec.encode({ type: "admission", credential }));
      } catch {
        if (this._isCurrentSocket(socket, generation)) this._failAdmission(socket);
        return;
      }
      if (this.admissionPendingSocket !== socket || !this._isCurrentSocket(socket, generation)) return;
      this.admissionCredentialSentSocket = socket;

      // A providerless legacy relay sends welcome immediately on open. If it
      // arrived while the credential callback was pending, welcome is the
      // release signal now that the admission frame has been sent.
      if (this.admissionQueuedMessages.some(message => message.type === "welcome")) {
        this._releaseAdmission();
      }
      return;
    }

    this.connected = true;
    this.connectionState = ConnectionState.Connected;

    if (wasReconnecting) {
      console.log(`[PeerConnection] Reconnected after ${this.reconnectAttempts} attempts`);
      this.emit("net:reconnected", { attempts: this.reconnectAttempts });
      this._flushMessageBuffer();
    } else {
      this.emit("net:connected");
    }

    // Reset reconnection state on successful connection
    this.reconnectAttempts = 0;
  }

  private _failAdmission(socket: WebSocket): void {
    if (this.admissionPendingSocket !== socket) return;
    this.admissionPendingSocket = null;
    this.admissionCredentialSentSocket = null;
    this.admissionWasReconnecting = false;
    this.admissionQueuedMessages = [];
    this.intentionalClose = true;
    this.emit("net:error", { payload: { error: new Error("Admission failed") } });
    try {
      socket.close(1008);
    } catch {
      // Ignore errors when closing
    }
  }

  private _onClose(socket: WebSocket, generation: number, code?: number, reason?: string) {
    if (!this._isCurrentSocket(socket, generation)) return;
    const closedSocket = socket;
    if (closedSocket && this.admissionPendingSocket === closedSocket) {
      this.admissionPendingSocket = null;
      this.admissionCredentialSentSocket = null;
      this.admissionWasReconnecting = false;
      this.admissionQueuedMessages = [];
    }
    this.connected = false;
    this.socket = null;

    // Normal closure codes: 1000 (normal), 1001 (going away)
    const isNormalClosure = code === 1000 || code === 1001;

    if (this.intentionalClose || isNormalClosure) {
      // Intentional disconnect - clear state and don't reconnect
      this._closeAllSyncPeers();
      this.peers.clear();
      this.connectionState = ConnectionState.Disconnected;
      this.emit("net:disconnected", { code, reason, intentional: true });
      return;
    }

    // Unexpected disconnect - try to reconnect
    this._closeAllSyncPeers();
    this.peers.clear();
    this.connectionState = ConnectionState.Reconnecting;
    this.emit("net:disconnected", { code, reason, intentional: false });

    this._scheduleReconnect();
  }

  private _onError(socket: WebSocket, generation: number, err: any) {
    if (!this._isCurrentSocket(socket, generation)) return;
    this.emit("net:error", { payload: { error: err } });

    // If not connected, the close handler will trigger reconnection
    // If connected, just emit the error (socket may recover)
  }

  // --- Reconnection Logic ---

  /**
   * Schedule a reconnection attempt with exponential backoff
   */
  private _scheduleReconnect(): void {
    if (!this.reconnectConfig.enabled) {
      console.log("[PeerConnection] Reconnection disabled");
      return;
    }

    if (this.reconnectAttempts >= this.reconnectConfig.maxAttempts) {
      console.error(`[PeerConnection] Max reconnection attempts (${this.reconnectConfig.maxAttempts}) exceeded`);
      this.connectionState = ConnectionState.Disconnected;
      this.emit("net:error", {
        payload: { error: new Error("Max reconnection attempts exceeded") }
      });
      return;
    }

    // Calculate delay with exponential backoff
    let delay = this.reconnectConfig.initialDelay *
      Math.pow(this.reconnectConfig.multiplier, this.reconnectAttempts);

    // Cap at max delay
    delay = Math.min(delay, this.reconnectConfig.maxDelay);

    // Add jitter if enabled (±25%)
    if (this.reconnectConfig.jitter) {
      const jitter = delay * 0.25 * (Math.random() * 2 - 1);
      delay = Math.round(delay + jitter);
    }

    this.reconnectAttempts++;

    console.log(`[PeerConnection] Reconnecting in ${delay}ms (attempt ${this.reconnectAttempts}/${this.reconnectConfig.maxAttempts === Infinity ? '∞' : this.reconnectConfig.maxAttempts})`);

    this.emit("net:reconnecting", {
      attempt: this.reconnectAttempts,
      delay,
      maxAttempts: this.reconnectConfig.maxAttempts
    });

    this.reconnectTimer = setTimeout(() => {
      this._connect();
    }, delay);
  }

  /**
   * Cancel pending reconnection
   */
  private _cancelReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  // Browser-style event wrapper
  private _handleMessageEvent(ev: any, socket: WebSocket, generation: number) {
    this._handleMessageData(ev.data, socket, generation);
  }

  // Core logic handling raw data string/buffer
  private _handleMessageData(data: any, socket: WebSocket, generation: number) {
    if (!this._isCurrentSocket(socket, generation)) return;
    if (this._rawByteLength(data) > this.maxRawMessageBytes) return;
    try {
      // Decode using codec (handles both binary and JSON)
      const msg = this.codec.decode(data) as NetworkMessage;

      if (this.admissionPendingSocket === socket && this.socket === socket) {
        this.admissionQueuedMessages.push(msg);
        if (
          this.admissionCredentialSentSocket === socket &&
          msg?.type === "welcome"
        ) {
          this._releaseAdmission();
        }
        return;
      }

      this._handleDecodedMessage(msg);
    } catch (err) {
      console.error("Network parse error", err);
    }
  }

  private _releaseAdmission(): void {
    const socket = this.admissionPendingSocket;
    if (!socket || this.admissionCredentialSentSocket !== socket || this.socket !== socket) return;

    const wasReconnecting = this.admissionWasReconnecting;
    const queuedMessages = this.admissionQueuedMessages.splice(0);
    this.admissionPendingSocket = null;
    this.admissionCredentialSentSocket = null;

    this.connected = true;
    this.connectionState = ConnectionState.Connected;
    if (wasReconnecting) {
      console.log(`[PeerConnection] Reconnected after ${this.reconnectAttempts} attempts`);
      this.emit("net:reconnected", { attempts: this.reconnectAttempts });
      this._flushMessageBuffer();
    } else {
      this.emit("net:connected");
    }
    this.reconnectAttempts = 0;

    for (const message of queuedMessages) {
      this._handleDecodedMessage(message);
    }
  }

  private _handleDecodedMessage(msg: NetworkMessage): void {
    switch (msg.type) {
      case "welcome":
        if (this.welcomeGeneration === this.socketGeneration) return;
        if (this._hasFromPeerId(msg) || !this._isValidPeerId((msg as any).peerId)) return;
        this.welcomeGeneration = this.socketGeneration;
        this.peerId = (msg as any).peerId;
        this.emit("net:ready", { peerId: this.peerId });
        break;

      case "peer:joined":
        if (this._hasFromPeerId(msg)) return;
        if ((msg as any).peerId !== this.peerId) {
          const peerId = (msg as any).peerId as string;
          if (!this._isValidPeerId(peerId)) return;
          this.peers.add(peerId);
          if (!this.syncPeers.has(peerId)) {
            const peer = createSyncPeerRef();
            this.syncPeers.set(peerId, peer);
            this.syncPeerIds.set(peer, peerId);
            for (const listener of this.syncOpenListeners) listener(peer);
          }
          this.emit("net:peer:connected", { peerId });
        }
        break;

      case "peer:left":
        {
          if (this._hasFromPeerId(msg)) return;
          const peerId = (msg as any).peerId as string;
          if (!this._isValidPeerId(peerId) || (!this.peers.has(peerId) && !this.syncPeers.has(peerId))) return;
          this.peers.delete(peerId);
          this._closeSyncPeer(peerId);
          this.emit("net:peer:disconnected", { peerId });
        }
        break;

      case "p2p":
        if (this._isSyncCandidate(msg.payload)) {
          const peer = typeof msg.fromPeerId === "string" ? this.syncPeers.get(msg.fromPeerId) : undefined;
          const frame = decodeSyncEnvelope(msg.payload);
          if (peer && frame) {
            for (const listener of this.syncFrameListeners) listener(peer, frame);
          }
          return;
        }
        if (this._isApplicationRecord(msg.payload)) {
          this._emitApplicationMessage({
            ...msg.payload,
            fromPeerId: msg.fromPeerId,
          });
        }
        break;

      case "error":
        this.emit("net:error", msg);
        break;

      default:
        if (this._isApplicationRecord(msg)) {
          this._emitApplicationMessage({
            ...msg,
            fromPeerId: msg.fromPeerId,
          });
        }
        break;
    }
  }

  private _isApplicationRecord(value: unknown): value is Record<string, any> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }

  private _isSyncCandidate(value: unknown): boolean {
    if (!this._isApplicationRecord(value)) return false;
    return value.version === 1 || value.kind === "sync";
  }

  private _closeSyncPeer(peerId: string): void {
    const peer = this.syncPeers.get(peerId);
    if (!peer) return;
    this.syncPeers.delete(peerId);
    this.syncPeerIds.delete(peer);
    for (const listener of this.syncCloseListeners) listener(peer);
  }

  private _closeAllSyncPeers(): void {
    for (const peerId of this.syncPeers.keys()) this._closeSyncPeer(peerId);
  }

  private _emitApplicationMessage(message: Record<string, any>): void {
    // Pass a complete event object. Otherwise an application record containing
    // both `type` and `payload` is mistaken for an IEvent by Emitter.emit().
    this.emit("net:message", {
      type: "net:message",
      payload: message,
      ts: Date.now(),
    });
  }

  private _isCurrentSocket(socket: WebSocket, generation: number): boolean {
    return this.socket === socket && this.socketGeneration === generation;
  }

  private _isValidPeerId(peerId: unknown): peerId is string {
    return typeof peerId === "string" && peerId.length > 0 && peerId.length <= MAX_PEER_ID_LENGTH &&
      /^[A-Za-z0-9._:-]+$/.test(peerId);
  }

  private _hasFromPeerId(message: NetworkMessage): boolean {
    return Object.prototype.hasOwnProperty.call(message, "fromPeerId");
  }

  private _rawByteLength(data: any): number {
    if (typeof data === "string") return new TextEncoder().encode(data).byteLength;
    if (data instanceof ArrayBuffer) return data.byteLength;
    if (ArrayBuffer.isView(data)) return data.byteLength;
    if (Array.isArray(data)) {
      return data.reduce((size, part) => size + this._rawByteLength(part), 0);
    }
    return Number.POSITIVE_INFINITY;
  }
}
