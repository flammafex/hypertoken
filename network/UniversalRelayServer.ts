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
 * UniversalRelayServer
 *
 * A WebSocket relay server for P2P signaling and message routing.
 *
 * Features:
 *   - Routes messages between connected peers
 *   - Handles WebRTC signaling (offer, answer, ice-candidate)
 *   - Rate limiting to prevent abuse
 *   - Health check endpoint for monitoring
 *   - Binary protocol support (MessagePack + compression)
 *
 * For authoritative game servers, use AuthoritativeServer instead.
 *
 * Usage:
 *   const server = new UniversalRelayServer({ port: 3000 });
 *   await server.start();
 */

import { createServer, IncomingMessage, ServerResponse } from "http";
import { Emitter } from "../core/events.js";
import { RateLimiter, RateLimitConfig } from "./RateLimiter.js";
import { MessageCodec, CodecConfig, jsonCodec } from "./MessageCodec.js";
import { WebSocketServer, WebSocket } from "ws";

export const DEFAULT_MAX_RAW_MESSAGE_BYTES = 1024 * 1024;
export const DEFAULT_MAX_ADMISSION_CREDENTIAL_BYTES = 64 * 1024;

export interface RelayAdmissionContext {
  operation: "connect";
  connectionId: string;
  remoteAddress?: string;
}

export interface RelayAdmissionDecision {
  allowed: boolean;
  reason?: string;
}

export interface RelayAdmissionProvider {
  authorize(credential: unknown, context: RelayAdmissionContext): Promise<RelayAdmissionDecision>;
}

interface PendingAdmission {
  connectionId: string;
  remoteAddress?: string;
  processing: boolean;
  timer: ReturnType<typeof setTimeout>;
}

function boundedOption(value: number | undefined, fallback: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(value as number)));
}

export interface UniversalRelayServerOptions {
  /** Listening port (default: 3000) */
  port?: number;
  /** Enable verbose logging (default: false) */
  verbose?: boolean;
  /** Rate limiting config (optional, enabled by default) */
  rateLimit?: Partial<RateLimitConfig> | false;
  /** Message codec (default: JSON for backward compatibility) */
  codec?: MessageCodec | Partial<CodecConfig>;
  /** Enable room multiplexing (default: true). When enabled, peers can create/join
   *  rooms and broadcasts are scoped to the room. Non-room peers broadcast to
   *  other non-room peers only (backward compatible). */
  rooms?: boolean;
  /** Optional asynchronous admission policy for new WebSocket connections. */
  admissionProvider?: RelayAdmissionProvider;
  /** Maximum time allowed for admission (default: 5000ms). */
  admissionTimeoutMs?: number;
  /** Maximum raw size of the first admission frame (default: 16KiB). */
  maxAdmissionFrameBytes?: number;
  /** Maximum raw size of any inbound WebSocket message (default: 1 MiB). */
  maxRawMessageBytes?: number;
  /** Compatibility alias for maxRawMessageBytes. */
  maxMessageBytes?: number;
  /** Maximum decoded/inflated codec message size (default: 4 MiB). */
  maxDecodedMessageBytes?: number;
  /** Maximum decoded admission credential size (default: 64 KiB). */
  maxAdmissionCredentialBytes?: number;
}

export interface ClientInfo {
  peerId: string;
  connectedAt: Date;
  metadata?: Record<string, unknown>;
  /** Whether this client uses binary protocol */
  binaryMode: boolean;
}

/**
 * Generate a human-readable room code (format: XXXX-XXXX).
 * Uses unambiguous characters (no 0/O/1/I/L).
 */
function generateRoomCode(): string {
  const chars = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  code += "-";
  for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

export class UniversalRelayServer extends Emitter {
  private httpServer: ReturnType<typeof createServer> | null = null;
  private wss: WebSocketServer | null = null;
  private clients: Map<WebSocket, ClientInfo> = new Map();
  private rateLimiter: RateLimiter | null = null;
  private readonly clientRateLimitKeys: Map<WebSocket, string> = new Map();
  private startTime: number = Date.now();
  private codec: MessageCodec;
  private readonly admissionProvider?: RelayAdmissionProvider;
  private readonly admissionTimeoutMs: number;
  private readonly maxAdmissionFrameBytes: number;
  private readonly maxRawMessageBytes: number;
  private readonly maxAdmissionCredentialBytes: number;
  private readonly pendingAdmissions: Map<WebSocket, PendingAdmission> = new Map();
  private admissionSequence = 0;

  /** Room multiplexing: roomCode → set of client WebSockets */
  private rooms: Map<string, Set<WebSocket>> = new Map();
  /** Track which room each peer is in: peerId → roomCode */
  private peerRooms: Map<string, string> = new Map();
  /** Whether room multiplexing is enabled */
  private readonly roomsEnabled: boolean;

  readonly port: number;
  readonly verbose: boolean;

  constructor(options: UniversalRelayServerOptions = {}) {
    super();

    this.port = options.port ?? 3000;
    this.verbose = options.verbose ?? false;
    this.roomsEnabled = options.rooms ?? true;
    this.admissionProvider = options.admissionProvider;
    this.admissionTimeoutMs = boundedOption(options.admissionTimeoutMs, 5000, 1, 60000);
    this.maxAdmissionFrameBytes = boundedOption(options.maxAdmissionFrameBytes, 16 * 1024, 1, 1024 * 1024);
    this.maxRawMessageBytes = boundedOption(
      options.maxRawMessageBytes ?? options.maxMessageBytes,
      DEFAULT_MAX_RAW_MESSAGE_BYTES,
      1,
      64 * 1024 * 1024,
    );
    this.maxAdmissionCredentialBytes = boundedOption(
      options.maxAdmissionCredentialBytes,
      DEFAULT_MAX_ADMISSION_CREDENTIAL_BYTES,
      1,
      DEFAULT_MAX_RAW_MESSAGE_BYTES,
    );

    // Setup codec (default to JSON for backward compatibility)
    if (options.codec instanceof MessageCodec) {
      this.codec = options.codec;
    } else if (options.codec) {
      this.codec = new MessageCodec({
        ...options.codec,
        ...(options.maxDecodedMessageBytes !== undefined
          ? { maxDecodedBytes: options.maxDecodedMessageBytes }
          : {}),
      });
    } else {
      this.codec = options.maxDecodedMessageBytes === undefined
        ? jsonCodec
        : new MessageCodec({ format: "json", maxDecodedBytes: options.maxDecodedMessageBytes });
    }

    // Initialize rate limiter unless explicitly disabled
    if (options.rateLimit !== false) {
      this.rateLimiter = new RateLimiter(options.rateLimit ?? {});
    }
  }

  /**
   * Start the relay server with HTTP health endpoint
   */
  async start(): Promise<void> {
    this.startTime = Date.now();

    // Create HTTP server with health check endpoint
    this.httpServer = createServer((req, res) => this._handleHttpRequest(req, res));

    // Attach WebSocket server to HTTP server
    this.wss = new WebSocketServer({ server: this.httpServer, maxPayload: this.maxRawMessageBytes });

    const codecFormat = this.codec.getConfig().format;
    console.log(`[UniversalRelay] Relay server running on ws://localhost:${this.port}`);
    console.log(`[UniversalRelay] Health check: http://localhost:${this.port}/health`);
    console.log(`[UniversalRelay] Protocol: ${codecFormat} (auto-detect per client)`);
    if (this.rateLimiter) {
      console.log(`[UniversalRelay] Rate limiting: enabled`);
    }

    this.wss.on("connection", (ws: WebSocket, request: IncomingMessage) => this._handleConnection(ws, request));

    return new Promise((resolve, reject) => {
      const server = this.httpServer!;
      const webSocketServer = this.wss!;
      let settled = false;
      const onError = (error: Error): void => {
        if (settled) return;
        settled = true;
        server.off("error", onError);
        // The WebSocketServer is attached to the HTTP server and has not
        // started listening successfully. Closing it here can wait forever
        // inside ws; closing the HTTP server is sufficient cleanup.
        this.wss = null;
        this.httpServer = null;
        try {
          server.close();
        } catch {
          // The listen failed before the server became active.
        }
        reject(error);
      };
      // ws mirrors listen failures as an error on WebSocketServer. Keep a
      // listener attached so a rejected start never becomes an unhandled
      // EventEmitter error.
      webSocketServer.on("error", (error: Error) => {
        if (!settled) onError(error);
        else if (this.verbose) console.error("[UniversalRelay] WebSocket server error:", error);
      });
      server.once("error", onError);
      server.listen(this.port, () => {
        settled = true;
        server.off("error", onError);
        this.emit("server:start", { payload: { port: this.port } });
        resolve();
      });
    });
  }

  /**
   * Handle HTTP requests (health check endpoint)
   */
  private _handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    if (req.url === "/health" || req.url === "/health/") {
      const health = {
        status: "healthy",
        uptime: Math.floor((Date.now() - this.startTime) / 1000),
        connections: this.clients.size,
        protocol: this.codec.getConfig().format,
        rateLimit: this.rateLimiter?.getStats() ?? null,
      };

      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(health));
      return;
    }

    if (req.url === "/ready" || req.url === "/ready/") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ready: true }));
      return;
    }

    // For any other HTTP request, return 426 Upgrade Required
    res.writeHead(426, { "Content-Type": "text/plain" });
    res.end("WebSocket connection required. Use ws:// protocol.");
  }

  /**
   * Stop the relay server and close all connections
   */
  stop(): void {
    if (this.verbose) {
      console.log("[UniversalRelay] Shutting down...");
    }

    // Close all client connections
    for (const [client] of this.clients) {
      try {
        client.close();
      } catch {
        // Ignore errors when closing
      }
    }
    for (const [client] of this.pendingAdmissions) {
      this._clearPendingAdmission(client);
      try {
        client.close();
      } catch {
        // Ignore errors when closing
      }
    }
    this.clients.clear();
    this.clientRateLimitKeys.clear();
    this.rooms.clear();
    this.peerRooms.clear();

    // Close the WebSocket server
    if (this.wss) {
      this.wss.close(() => {
        if (this.verbose) {
          console.log("[UniversalRelay] Server stopped");
        }
      });
      this.wss = null;
    }

    // Close HTTP server
    this.httpServer?.close();
    this.httpServer = null;

    // Cleanup rate limiter
    this.rateLimiter?.destroy();

    this.emit("server:stop");
  }

  /**
   * Get current client count
   */
  get clientCount(): number {
    return this.clients.size;
  }

  /*───────────────────────────────────────────────
    Private: Connection handling
  ───────────────────────────────────────────────*/

  private _handleConnection(ws: WebSocket, request?: IncomingMessage): void {
    if (this.admissionProvider) {
      this._startAdmission(ws, request);
      return;
    }

    this._activateClient(ws);
  }

  private _activateClient(ws: WebSocket, rateLimitKey?: string): void {
    const peerId = `peer-${Date.now().toString(36)}-${Math.random().toString(36).substring(2, 7)}`;
    const clientInfo: ClientInfo = {
      peerId,
      connectedAt: new Date(),
      binaryMode: false // Will be set on first message
    };

    this.clients.set(ws, clientInfo);
    this.clientRateLimitKeys.set(ws, rateLimitKey ?? peerId);

    if (this.verbose) {
      console.log(`[UniversalRelay] Client connected: ${peerId} (${this.clients.size} total)`);
    }

    // Send welcome message (use JSON initially, client will set binary mode on first message)
    this._send(ws, clientInfo, {
      type: "welcome",
      peerId,
      clientCount: this.clients.size
    });

    // Notify other peers
    this._broadcast({ type: "peer:joined", peerId }, ws);

    // Send list of existing peers to the new client
    for (const info of this.clients.values()) {
      if (info.peerId !== peerId && (!this.roomsEnabled || !this.peerRooms.has(info.peerId))) {
        this._send(ws, clientInfo, { type: "peer:joined", peerId: info.peerId });
      }
    }

    // Set up message handler
    ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      // Convert to Uint8Array for unified handling
      let rawData: Uint8Array;
      if (Buffer.isBuffer(data)) {
        rawData = new Uint8Array(data);
      } else if (data instanceof ArrayBuffer) {
        rawData = new Uint8Array(data);
      } else if (Array.isArray(data)) {
        rawData = new Uint8Array(Buffer.concat(data));
      } else {
        rawData = new Uint8Array(data as ArrayBuffer);
      }
      this._handleMessage(ws, clientInfo, rawData);
    });

    // Set up close handler
    ws.on("close", () => {
      this.clients.delete(ws);
      const clientRateLimitKey = this.clientRateLimitKeys.get(ws) ?? peerId;
      this.rateLimiter?.remove(clientRateLimitKey);
      this.clientRateLimitKeys.delete(ws);

      // Clean up room membership (notifies room peers if applicable)
      const wasInRoom = this.roomsEnabled && this.peerRooms.has(peerId);
      if (wasInRoom) {
        this._leaveCurrentRoom(ws, clientInfo);
      } else {
        // Not in a room — broadcast to non-room peers (backward compat)
        this._broadcast({ type: "peer:left", peerId });
      }

      if (this.verbose) {
        console.log(`[UniversalRelay] Client disconnected: ${peerId} (${this.clients.size} remaining)`);
      }

      this.emit("client:disconnect", { payload: { peerId } });
    });

    // Set up error handler
    ws.on("error", (err) => {
      if (this.verbose) {
        console.error(`[UniversalRelay] WebSocket error for ${peerId}:`, err);
      }
    });

    this.emit("client:connect", { payload: { peerId } });
  }

  private _startAdmission(ws: WebSocket, request?: IncomingMessage): void {
    const pending: PendingAdmission = {
      connectionId: `connection-${Date.now().toString(36)}-${(++this.admissionSequence).toString(36)}-${Math.random().toString(36).substring(2, 7)}`,
      remoteAddress: request?.socket?.remoteAddress,
      processing: false,
      timer: setTimeout(() => this._rejectAdmission(ws), this.admissionTimeoutMs),
    };
    this.pendingAdmissions.set(ws, pending);

    ws.on("message", (data: Buffer | ArrayBuffer | Buffer[]) => {
      this._handleAdmissionMessage(ws, data);
    });
    ws.on("close", () => {
      if (this.pendingAdmissions.has(ws)) this._clearPendingAdmission(ws);
    });
    ws.on("error", () => {
      if (this.pendingAdmissions.has(ws)) this._rejectAdmission(ws);
    });
  }

  private _handleAdmissionMessage(ws: WebSocket, data: Buffer | ArrayBuffer | Buffer[]): void {
    const pending = this.pendingAdmissions.get(ws);
    if (!pending) return;

    if (this.rateLimiter && !this.rateLimiter.check(pending.connectionId)) {
      this._rejectAdmission(ws);
      return;
    }

    if (pending.processing) {
      this._rejectAdmission(ws);
      return;
    }
    pending.processing = true;

    const rawData = this._rawData(data);
    if (rawData.byteLength > this.maxRawMessageBytes || rawData.byteLength > this.maxAdmissionFrameBytes) {
      this._rejectAdmission(ws);
      return;
    }

    let message: any;
    try {
      message = this.codec.decode(rawData) as any;
    } catch {
      this._rejectAdmission(ws);
      return;
    }

    if (
      !message ||
      typeof message !== "object" ||
      Array.isArray(message) ||
      message.type !== "admission" ||
      !Object.prototype.hasOwnProperty.call(message, "credential") ||
      message.credential === undefined
    ) {
      this._rejectAdmission(ws);
      return;
    }

    let credentialBytes: number;
    try {
      credentialBytes = Buffer.byteLength(JSON.stringify(message.credential), "utf8");
    } catch {
      this._rejectAdmission(ws);
      return;
    }
    if (!Number.isFinite(credentialBytes) || credentialBytes > this.maxAdmissionCredentialBytes) {
      this._rejectAdmission(ws);
      return;
    }

    const provider = this.admissionProvider;
    if (!provider) {
      this._rejectAdmission(ws);
      return;
    }

    void this._authorizeAdmission(ws, pending, message.credential, provider);
  }

  private async _authorizeAdmission(
    ws: WebSocket,
    pending: PendingAdmission,
    credential: unknown,
    provider: RelayAdmissionProvider,
  ): Promise<void> {
    let decision: RelayAdmissionDecision | undefined;
    try {
      decision = await provider.authorize(credential, {
        operation: "connect",
        connectionId: pending.connectionId,
        ...(pending.remoteAddress ? { remoteAddress: pending.remoteAddress } : {}),
      });
    } catch {
      this._rejectAdmission(ws);
      return;
    }

    if (this.pendingAdmissions.get(ws) !== pending || decision?.allowed !== true) {
      if (this.pendingAdmissions.has(ws)) this._rejectAdmission(ws);
      return;
    }

    this._clearPendingAdmission(ws, true);
    this._activateClient(ws, pending.connectionId);
  }

  private _rejectAdmission(ws: WebSocket): void {
    if (!this.pendingAdmissions.has(ws)) return;
    this._clearPendingAdmission(ws);
    try {
      ws.close(1008);
    } catch {
      // Ignore errors when closing
    }
  }

  private _clearPendingAdmission(ws: WebSocket, retainRateLimitKey = false): void {
    const pending = this.pendingAdmissions.get(ws);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pendingAdmissions.delete(ws);
    if (!retainRateLimitKey) this.rateLimiter?.remove(pending.connectionId);
  }

  private _rawData(data: Buffer | ArrayBuffer | Buffer[]): Uint8Array {
    if (Buffer.isBuffer(data)) return new Uint8Array(data);
    if (data instanceof ArrayBuffer) return new Uint8Array(data);
    if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
    return new Uint8Array(data as ArrayBuffer);
  }

  /*───────────────────────────────────────────────
    Private: Message handling
  ───────────────────────────────────────────────*/

  private async _handleMessage(ws: WebSocket, clientInfo: ClientInfo, rawData: Uint8Array): Promise<void> {
    const fromPeerId = clientInfo.peerId;
    const rateLimitKey = this.clientRateLimitKeys.get(ws) ?? fromPeerId;

    // Check before content sniffing or codec allocation.
    if (rawData.byteLength > this.maxRawMessageBytes) {
      try {
        ws.close(1009, "Message too large");
      } catch {
        // Ignore errors when closing.
      }
      return;
    }

    // Rate limiting check
    if (this.rateLimiter && !this.rateLimiter.check(rateLimitKey)) {
      if (this.verbose) {
        console.warn(`[UniversalRelay] Rate limit exceeded for ${fromPeerId}, closing connection`);
      }
      ws.close(1008, "Rate limit exceeded");
      return;
    }

    try {
      // Detect if client is using binary protocol
      const isBinary = this.codec.isBinaryEncoded(rawData);
      if (isBinary && !clientInfo.binaryMode) {
        clientInfo.binaryMode = true;
        if (this.verbose) {
          console.log(`[UniversalRelay] Client ${fromPeerId} using binary protocol`);
        }
      }

      // Decode message using codec
      const msg = this.codec.decode(rawData) as any;

      // Admission is reserved in every mode. A legacy relay drops an
      // accidental admission frame; an admission-enabled relay closes an
      // already activated client that repeats the credential-bearing frame.
      if (msg?.type === "admission") {
        if (this.admissionProvider) {
          try {
            ws.close(1008);
          } catch {
            // Ignore errors when closing
          }
        }
        return;
      }

      // These records are relay authority, never client traffic. Drop them
      // before any target or broadcast routing can add a forged roster event.
      if (msg && ["welcome", "peer:joined", "peer:left"].includes(msg.type)) {
        return;
      }

      // Handle room protocol messages (if rooms enabled)
      if (this.roomsEnabled && this._isRoomMessage(msg)) {
        this._handleRoomMessage(ws, clientInfo, msg);
        return;
      }

      // Handle WebRTC signaling
      if (this._isWebRTCSignaling(msg)) {
        this._routeWebRTCSignaling(fromPeerId, msg);
        return;
      }

      // Handle targeted messages (peer-to-peer routing)
      if (msg.targetPeerId) {
        this._routeToTarget(fromPeerId, msg);
        return;
      }

      // Broadcast to all other peers
      this._broadcast({ ...msg, fromPeerId }, ws);

    } catch (err) {
      if (this.verbose) {
        console.error("[UniversalRelay] Message handling error:", err);
      }

      this._send(ws, clientInfo, {
        cmd: "error",
        message: err instanceof Error ? err.message : "Unknown error"
      });
    }
  }

  /*───────────────────────────────────────────────
    Private: WebRTC signaling
  ───────────────────────────────────────────────*/

  private _isWebRTCSignaling(msg: any): boolean {
    return msg.payload && [
      "webrtc-offer",
      "webrtc-answer",
      "webrtc-ice-candidate"
    ].includes(msg.payload.type);
  }

  private _routeWebRTCSignaling(fromPeerId: string, msg: any): void {
    const targetPeerId = msg.targetPeerId;
    const signalType = msg.payload?.type;

    if (!targetPeerId) {
      if (this.verbose) {
        console.warn("[UniversalRelay] WebRTC signaling missing targetPeerId");
      }
      return;
    }

    if (this.verbose) {
      console.log(`[UniversalRelay] Routing WebRTC ${signalType}: ${fromPeerId} -> ${targetPeerId}`);
    }

    // Find target client and send
    for (const [client, info] of this.clients) {
      if (info.peerId === targetPeerId) {
        if (!this._samePartition(fromPeerId, targetPeerId)) return;
        this._send(client, info, { ...msg, fromPeerId });
        return;
      }
    }

    if (this.verbose) {
      console.warn(`[UniversalRelay] WebRTC target peer not found: ${targetPeerId}`);
    }
  }

  /*───────────────────────────────────────────────
    Private: Room multiplexing
  ───────────────────────────────────────────────*/

  private _isRoomMessage(msg: any): boolean {
    return msg.type === "room:create" || msg.type === "room:join" || msg.type === "room:leave";
  }

  private _handleRoomMessage(ws: WebSocket, clientInfo: ClientInfo, msg: any): void {
    switch (msg.type) {
      case "room:create": {
        // Generate unique room code
        let roomCode: string;
        let attempts = 0;
        do {
          roomCode = generateRoomCode();
          attempts++;
        } while (this.rooms.has(roomCode) && attempts < 100);

        if (this.rooms.has(roomCode)) {
          this._send(ws, clientInfo, { type: "room:error", message: "Could not generate unique room code" });
          return;
        }

        // Leave current room if in one, and remove the peer from the old
        // roomless roster before entering the new partition.
        const wasRoomless = !this.peerRooms.has(clientInfo.peerId);
        this._leaveCurrentRoom(ws, clientInfo);
        if (wasRoomless) this._notifyNonRoomPeers(clientInfo.peerId, ws, "peer:left");

        // Create room and add peer
        this.rooms.set(roomCode, new Set([ws]));
        this.peerRooms.set(clientInfo.peerId, roomCode);

        // Respond
        this._send(ws, clientInfo, { type: "room:created", roomCode });

        if (this.verbose) {
          console.log(`[UniversalRelay] Room created: ${roomCode} by ${clientInfo.peerId}`);
        }
        break;
      }

      case "room:join": {
        const roomCode = (msg.payload?.roomCode || msg.roomCode || "").toUpperCase().trim();
        const room = this.rooms.get(roomCode);

        if (!room) {
          this._send(ws, clientInfo, { type: "room:error", message: "Room not found" });
          return;
        }

        // Leave current room if in one, and remove the peer from the old
        // roomless roster before entering the new partition.
        const wasRoomless = !this.peerRooms.has(clientInfo.peerId);
        this._leaveCurrentRoom(ws, clientInfo);
        if (wasRoomless) this._notifyNonRoomPeers(clientInfo.peerId, ws, "peer:left");

        // Join new room
        room.add(ws);
        this.peerRooms.set(clientInfo.peerId, roomCode);

        // Send existing peers in room to new joiner
        for (const [client, info] of this.clients) {
          if (client !== ws && this.peerRooms.get(info.peerId) === roomCode) {
            this._send(ws, clientInfo, { type: "peer:joined", peerId: info.peerId });
          }
        }

        // Notify room peers of new joiner
        this._broadcastToRoom(roomCode, { type: "peer:joined", peerId: clientInfo.peerId }, ws);

        // Respond
        this._send(ws, clientInfo, { type: "room:joined", roomCode });

        if (this.verbose) {
          console.log(`[UniversalRelay] Peer ${clientInfo.peerId} joined room ${roomCode}`);
        }
        break;
      }

      case "room:leave": {
        const wasInRoom = this.peerRooms.has(clientInfo.peerId);
        this._leaveCurrentRoom(ws, clientInfo);
        if (wasInRoom) {
          this._notifyNonRoomPeers(clientInfo.peerId, ws, "peer:joined");
          for (const [client, info] of this.clients) {
            if (client !== ws && !this.peerRooms.has(info.peerId)) {
              this._send(ws, clientInfo, { type: "peer:joined", peerId: info.peerId });
            }
          }
        }
        this._send(ws, clientInfo, { type: "room:left" });
        break;
      }
    }
  }

  /**
   * Remove a peer from their current room (if any).
   * Notifies remaining room peers of the departure.
   */
  private _leaveCurrentRoom(ws: WebSocket, clientInfo: ClientInfo): void {
    const roomCode = this.peerRooms.get(clientInfo.peerId);
    if (!roomCode) return;

    const room = this.rooms.get(roomCode);
    if (room) {
      room.delete(ws);
      if (room.size === 0) {
        this.rooms.delete(roomCode);
        if (this.verbose) {
          console.log(`[UniversalRelay] Room ${roomCode} deleted (empty)`);
        }
      } else {
        // Notify remaining peers
        this._broadcastToRoom(roomCode, { type: "peer:left", peerId: clientInfo.peerId });
      }
    }
    this.peerRooms.delete(clientInfo.peerId);
  }

  /**
   * Broadcast a message to all peers in a specific room.
   */
  private _broadcastToRoom(roomCode: string, msg: any, excludeWs?: WebSocket): void {
    const room = this.rooms.get(roomCode);
    if (!room) return;

    const jsonStr = JSON.stringify(msg);
    for (const client of room) {
      if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
        const info = this.clients.get(client);
        if (info) {
          if (info.binaryMode) {
            client.send(this.codec.encode(msg));
          } else {
            client.send(jsonStr);
          }
        }
      }
    }
  }

  /*───────────────────────────────────────────────
    Private: Message routing
  ───────────────────────────────────────────────*/

  private _routeToTarget(fromPeerId: string, msg: any): void {
    const targetPeerId = msg.targetPeerId;

    for (const [client, info] of this.clients) {
      if (info.peerId === targetPeerId) {
        if (!this._samePartition(fromPeerId, targetPeerId)) return;
        this._send(client, info, { ...msg, fromPeerId });
        return;
      }
    }

    if (this.verbose) {
      console.warn(`[UniversalRelay] Target peer not found: ${targetPeerId}`);
    }
  }

  private _samePartition(fromPeerId: string, targetPeerId: string): boolean {
    if (!this.roomsEnabled) return true;
    return this.peerRooms.get(fromPeerId) === this.peerRooms.get(targetPeerId);
  }

  private _notifyNonRoomPeers(peerId: string, excluded: WebSocket, type: "peer:left" | "peer:joined"): void {
    if (!this.roomsEnabled) return;
    for (const [client, info] of this.clients) {
      if (client !== excluded && !this.peerRooms.has(info.peerId)) {
        this._send(client, info, { type, peerId });
      }
    }
  }

  private _send(ws: WebSocket, clientInfo: ClientInfo, msg: any): void {
    if (ws.readyState !== WebSocket.OPEN) return;

    // Use JSON for clients that haven't indicated binary support yet
    if (!clientInfo.binaryMode) {
      ws.send(JSON.stringify(msg));
    } else {
      const encoded = this.codec.encode(msg);
      ws.send(encoded);
    }
  }

  private _broadcast(msg: any, excludeWs?: WebSocket): void {
    // If rooms are enabled, scope broadcast to sender's room
    if (this.roomsEnabled && excludeWs) {
      const senderInfo = this.clients.get(excludeWs);
      const senderRoom = senderInfo ? this.peerRooms.get(senderInfo.peerId) : undefined;

      if (senderRoom) {
        // Sender is in a room — broadcast to room peers only
        this._broadcastToRoom(senderRoom, msg, excludeWs);
        return;
      }
      // Sender is not in a room — broadcast to non-room peers only (backward compat)
    }

    // Pre-encode for efficiency
    const jsonStr = JSON.stringify(msg);
    const binaryData = this.codec.getConfig().format === "msgpack"
      ? this.codec.encode(msg) as Uint8Array
      : null;

    for (const [client, info] of this.clients) {
      if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
        // Skip peers in rooms (they only receive room-scoped broadcasts)
        if (this.roomsEnabled && this.peerRooms.has(info.peerId)) continue;

        if (info.binaryMode && binaryData) {
          client.send(binaryData);
        } else {
          client.send(jsonStr);
        }
      }
    }
  }
}

// Default export for convenience
export default UniversalRelayServer;
