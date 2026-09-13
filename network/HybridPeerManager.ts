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
 * network/HybridPeerManager.ts
 * Unified peer management with automatic WebRTC upgrade and WebSocket fallback
 *
 * Provides a seamless interface that:
 * 1. Starts with WebSocket for initial connection and signaling
 * 2. Automatically upgrades to WebRTC for lower latency
 * 3. Gracefully falls back to WebSocket if WebRTC fails
 */
import { Emitter } from "../core/events.js";
import {
  PeerConnection,
  PeerConnectionOptions,
  ReconnectConfig,
  ConnectionState
} from "./PeerConnection.js";
import { WebRTCConnection, WebRTCConfig, DEFAULT_RTC_CONFIG } from "./WebRTCConnection.js";
import { SignalingService } from "./SignalingService.js";
import { MessageCodec } from "./MessageCodec.js";
import type { SyncPeerRef, SyncTransport, SyncPeerListener, SyncFrameListener } from "../core/SyncTransport.js";
import { decodeSyncEnvelope, encodeSyncEnvelope } from "./SyncWire.js";

export interface HybridPeerManagerOptions {
  url: string;
  rtcConfig?: WebRTCConfig;
  autoUpgrade?: boolean; // Automatically attempt WebRTC upgrade
  upgradeDelay?: number;  // Delay before attempting upgrade (ms)
  /** Reconnection configuration for WebSocket */
  reconnect?: Partial<ReconnectConfig> | false;
  /** Options for PeerConnection */
  peerConnectionOptions?: PeerConnectionOptions;
}

/**
 * HybridPeerManager manages both WebSocket and WebRTC connections
 *
 * Events emitted (forwards from PeerConnection and WebRTCConnection):
 * - 'net:connected' - WebSocket connected
 * - 'net:ready' - Assigned peerId from server
 * - 'net:disconnected' - WebSocket disconnected
 * - 'net:reconnecting' - WebSocket reconnection attempt starting
 * - 'net:reconnected' - WebSocket successfully reconnected
 * - 'net:peer:connected' - New peer joined (via WebSocket)
 * - 'net:peer:disconnected' - Peer left
 * - 'net:message' - Application data received (sync uses SyncTransport)
 * - 'net:error' - Connection error
 * - 'rtc:upgraded' - WebRTC connection established for a peer
 * - 'rtc:downgraded' - Fell back to WebSocket for a peer
 * - 'rtc:connection-failed' - WebRTC connection attempt failed
 * - 'rtc:retrying' - Reserved legacy event; no TURN retry is performed
 */
export class HybridPeerManager extends Emitter implements SyncTransport {
  private wsConnection: PeerConnection;
  private signalingService: SignalingService;
  private rtcConnections: Map<string, WebRTCConnection>;
  private rtcConfig: WebRTCConfig;
  private autoUpgrade: boolean;
  private upgradeDelay: number;

  // Track which peers we've initiated WebRTC with to avoid duplicates
  private initiatedRTC: Set<string>;
  // Delayed upgrades must not outlive the WebSocket peer lifecycle.
  private upgradeTimers: Map<string, ReturnType<typeof setTimeout>>;
  private peerGenerations: Map<string, number>;
  private nextPeerGeneration = 0;
  private lifecycleGeneration = 0;

  constructor(options: HybridPeerManagerOptions) {
    super();

    this.rtcConfig = options.rtcConfig || DEFAULT_RTC_CONFIG;
    if (!this.rtcConfig.codec && options.peerConnectionOptions?.codec) {
      this.rtcConfig = {
        ...this.rtcConfig,
        codec: options.peerConnectionOptions.codec instanceof MessageCodec
          ? options.peerConnectionOptions.codec
          : new MessageCodec(options.peerConnectionOptions.codec),
      };
    }
    this.autoUpgrade = options.autoUpgrade !== false; // Default true
    this.upgradeDelay = options.upgradeDelay ?? 500;

    this.rtcConnections = new Map();
    this.initiatedRTC = new Set();
    this.upgradeTimers = new Map();
    this.peerGenerations = new Map();

    // Create WebSocket connection with reconnection options
    const peerOptions: PeerConnectionOptions = {
      ...options.peerConnectionOptions,
      reconnect: options.reconnect,
    };
    this.wsConnection = new PeerConnection(options.url, null, peerOptions);
    this.signalingService = new SignalingService(this.wsConnection);

    this.setupWebSocketHandlers();
    this.setupSignalingHandlers();
  }

  /**
   * Get the WebSocket connection state
   */
  getConnectionState(): ConnectionState {
    return this.wsConnection.getConnectionState();
  }

  /**
   * Connect to the server via WebSocket
   */
  connect(): void {
    this.wsConnection.connect();
  }

  /**
   * Disconnect from all peers
   */
  disconnect(): void {
    this.invalidateAllRTC();

    // Close WebSocket
    this.wsConnection.disconnect();
  }

  /**
   * Send data to a specific peer
   * Prefers WebRTC if available, falls back to WebSocket
   */
  sendToPeer(targetPeerId: string, payload: any): void {
    const rtcConn = this.rtcConnections.get(targetPeerId);

    if (rtcConn && rtcConn.isConnected()) {
      // Fast path: Send via WebRTC DataChannel
      const success = rtcConn.send(payload);
      if (success) {
        return;
      }
      // If WebRTC send failed, fall through to WebSocket
      console.warn(`[Hybrid] WebRTC send failed to ${targetPeerId}, using WebSocket fallback`);
    }

    // Fallback: Send via WebSocket relay
    this.wsConnection.sendToPeer(targetPeerId, payload);
  }

  onSyncPeerOpen(listener: SyncPeerListener): () => void {
    return this.wsConnection.onSyncPeerOpen(listener);
  }

  onSyncPeerClose(listener: SyncPeerListener): () => void {
    return this.wsConnection.onSyncPeerClose(listener);
  }

  onSyncFrame(listener: SyncFrameListener): () => void {
    const offWebSocket = this.wsConnection.onSyncFrame(listener);
    this._syncFrameListeners.add(listener);
    return () => {
      offWebSocket();
      this._syncFrameListeners.delete(listener);
    };
  }

  sendSync(peer: SyncPeerRef, frame: Uint8Array): boolean {
    const peerId = this._peerIdForSyncRef(peer);
    if (!peerId) return false;
    const rtcConn = this.rtcConnections.get(peerId);
    if (rtcConn?.isConnected()) {
      const accepted = rtcConn.send(encodeSyncEnvelope(frame, this.wsConnection.getSyncCodec()));
      if (accepted) return true;
    }
    return this.wsConnection.sendSync(peer, frame);
  }

  private _peerIdForSyncRef(peer: SyncPeerRef): string | undefined {
    for (const peerId of this.wsConnection.peers) {
      if (this.wsConnection.getSyncPeerRef(peerId) === peer) return peerId;
    }
    return undefined;
  }

  /**
   * Broadcast data to all connected peers
   */
  broadcast(type: string, payload: any = {}): void {
    const rtcSent = new Set<string>();

    // Send to all WebRTC-connected peers directly
    for (const [peerId, rtcConn] of this.rtcConnections) {
      if (rtcConn.isConnected()) {
        rtcConn.send({ type, payload });
        rtcSent.add(peerId);
      }
    }

    // Send to remaining peers via WebSocket relay (avoid double-delivery)
    if (rtcSent.size === 0) {
      this.wsConnection.broadcast(type, payload);
    } else {
      for (const peerId of this.wsConnection.peers) {
        if (!rtcSent.has(peerId)) {
          this.wsConnection.sendToPeer(peerId, { type, payload });
        }
      }
    }
  }

  /**
   * Get the local peer ID
   */
  getPeerId(): string | null {
    return this.wsConnection.peerId;
  }

  /**
   * Get list of connected peers (via WebSocket)
   */
  getPeers(): Set<string> {
    return this.wsConnection.peers;
  }

  /**
   * Check if a peer is connected via WebRTC
   */
  isWebRTCConnected(peerId: string): boolean {
    const rtcConn = this.rtcConnections.get(peerId);
    return rtcConn ? rtcConn.isConnected() : false;
  }

  /**
   * Get WebSocket connection (for advanced use)
   */
  getWebSocketConnection(): PeerConnection {
    return this.wsConnection;
  }

  /**
   * Manually initiate WebRTC connection to a peer
   */
  async upgradeToWebRTC(peerId: string): Promise<void> {
    const lifecycleGeneration = this.lifecycleGeneration;
    const existingGeneration = this.peerGenerations.get(peerId);

    if (!this.wsConnection.peers.has(peerId)) return;
    const peerGeneration = existingGeneration ?? this.newPeerGeneration(peerId);

    await this.upgradeToWebRTCForGeneration(peerId, peerGeneration, lifecycleGeneration);
  }

  private async upgradeToWebRTCForGeneration(
    peerId: string,
    peerGeneration: number,
    lifecycleGeneration: number,
  ): Promise<void> {
    // The peer may have left while the delayed upgrade was pending.
    if (!this.isPeerGenerationCurrent(peerId, peerGeneration, lifecycleGeneration)) return;

    if (this.rtcConnections.has(peerId)) {
      console.warn(`[Hybrid] WebRTC connection to ${peerId} already exists`);
      return;
    }

    if (this.initiatedRTC.has(peerId)) {
      console.log(`[Hybrid] WebRTC connection to ${peerId} already initiated`);
      return;
    }

    this.initiatedRTC.add(peerId);

    console.log(`[Hybrid] Initiating WebRTC connection to ${peerId}`);

    // Recheck immediately before construction as well as after the async
    // offer below. This closes the timer/leave race without creating a stale
    // RTCPeerConnection.
    if (!this.isPeerGenerationCurrent(peerId, peerGeneration, lifecycleGeneration)) {
      this.initiatedRTC.delete(peerId);
      return;
    }

    let rtcConn: WebRTCConnection;
    try {
      rtcConn = new WebRTCConnection(peerId, this.rtcConfig);
    } catch (error) {
      this.initiatedRTC.delete(peerId);
      this.emit('rtc:connection-failed', {
        peerId,
        retryCount: 0,
        willRetry: false,
        error,
      });
      this.emit('rtc:downgraded', { peerId });
      return;
    }
    this.rtcConnections.set(peerId, rtcConn);

    this.setupWebRTCHandlers(rtcConn, peerId);

    // Create and send offer
    try {
      const offer = await rtcConn.createOffer();

      // A leave/disconnect may have happened while createOffer was pending,
      // or a replacement connection may now occupy this map entry.
      if (
        !this.isPeerGenerationCurrent(peerId, peerGeneration, lifecycleGeneration) ||
        this.rtcConnections.get(peerId) !== rtcConn
      ) {
        if (this.rtcConnections.get(peerId) === rtcConn) this.rtcConnections.delete(peerId);
        rtcConn.close();
        return;
      }

      this.signalingService.sendOffer(peerId, offer);
    } catch (error) {
      if (this.rtcConnections.get(peerId) !== rtcConn) return;
      this.rtcConnections.delete(peerId);
      this.initiatedRTC.delete(peerId);
      rtcConn.close();
      this.emit('rtc:connection-failed', {
        peerId,
        retryCount: 0,
        willRetry: false,
        error,
      });
      this.emit('rtc:downgraded', { peerId });
    }
  }

  /**
   * Setup handlers for WebSocket events
   */
  private setupWebSocketHandlers(): void {
    // Forward WebSocket events
    this.wsConnection.on('net:connected', (evt) => {
      this.emit('net:connected', evt);
    });

    this.wsConnection.on('net:ready', (evt) => {
      this.emit('net:ready', evt);
    });

    this.wsConnection.on('net:peer:connected', (evt) => {
      const { peerId } = evt.payload;
      this.cancelUpgrade(peerId);
      const peerGeneration = this.newPeerGeneration(peerId);

      // A repeated join notification represents a replacement lifecycle for
      // this peer. Do not let the old connection's events affect the new one.
      const previousRTC = this.rtcConnections.get(peerId);
      if (previousRTC) {
        this.rtcConnections.delete(peerId);
        previousRTC.close();
      }
      this.initiatedRTC.delete(peerId);
      this.emit('net:peer:connected', evt);

      // Auto-upgrade to WebRTC after delay
      // Use tie-breaker to prevent glare (both sides initiating simultaneously)
      // Only the peer with the lexicographically "lower" ID initiates the connection
      const myPeerId = this.getPeerId();
      const shouldInitiate = myPeerId && peerId && myPeerId < peerId;

      if (this.autoUpgrade && peerId) {
        if (shouldInitiate) {
          const lifecycleGeneration = this.lifecycleGeneration;
          const timer = setTimeout(() => {
            if (this.upgradeTimers.get(peerId) === timer) this.upgradeTimers.delete(peerId);
            this.upgradeToWebRTCForGeneration(peerId, peerGeneration, lifecycleGeneration).catch(err => {
              console.error(`[Hybrid] Failed to upgrade to WebRTC for ${peerId}:`, err);
            });
          }, this.upgradeDelay);
          this.upgradeTimers.set(peerId, timer);
        } else {
          console.log(`[Hybrid] Skipping WebRTC initiation for ${peerId} (waiting for remote peer to initiate)`);
        }
      }
    });

    this.wsConnection.on('net:peer:disconnected', (evt) => {
      const { peerId } = evt.payload;

      this.cancelUpgrade(peerId);
      this.invalidatePeerGeneration(peerId);

      // Clean up WebRTC connection if exists
      const rtcConn = this.rtcConnections.get(peerId);
      if (rtcConn) {
        this.rtcConnections.delete(peerId);
        rtcConn.close();
      }
      this.initiatedRTC.delete(peerId);

      this.emit('net:peer:disconnected', evt);
    });

    this.wsConnection.on('net:message', (evt) => {
      // Forward non-signaling messages
      const payload = evt.payload;
      if (!payload || !['webrtc-offer', 'webrtc-answer', 'webrtc-ice-candidate'].includes(payload.type)) {
        this.emit('net:message', evt);
      }
    });

    this.wsConnection.on('net:error', (evt) => {
      this.emit('net:error', evt);
    });

    this.wsConnection.on('net:disconnected', (evt) => {
      this.invalidateAllRTC();

      this.emit('net:disconnected', evt);
    });

    // Forward reconnection events
    this.wsConnection.on('net:reconnecting', (evt) => {
      this.emit('net:reconnecting', evt);
    });

    this.wsConnection.on('net:reconnected', (evt) => {
      this.emit('net:reconnected', evt);
    });
  }

  /**
   * Setup handlers for WebRTC signaling
   */
  private setupSignalingHandlers(): void {
    // Handle incoming offers (we are the receiver)
    this.signalingService.on('signal:offer', async (evt) => {
      const { fromPeerId, offer } = evt.payload;

      if (!this.wsConnection.peers.has(fromPeerId)) return;
      const peerGeneration = this.peerGenerations.get(fromPeerId) ?? this.newPeerGeneration(fromPeerId);
      const lifecycleGeneration = this.lifecycleGeneration;

      console.log(`[Hybrid] Received WebRTC offer from ${fromPeerId}`);

      // Create WebRTC connection if it doesn't exist
      let rtcConn = this.rtcConnections.get(fromPeerId);
      if (!rtcConn) {
        if (!this.isPeerGenerationCurrent(fromPeerId, peerGeneration, lifecycleGeneration)) return;
        rtcConn = new WebRTCConnection(fromPeerId, this.rtcConfig);
        this.rtcConnections.set(fromPeerId, rtcConn);
        this.setupWebRTCHandlers(rtcConn, fromPeerId);
      }

      // Handle offer and send answer
      const answer = await rtcConn.handleOffer(offer);
      if (
        !this.isPeerGenerationCurrent(fromPeerId, peerGeneration, lifecycleGeneration) ||
        this.rtcConnections.get(fromPeerId) !== rtcConn
      ) {
        if (this.rtcConnections.get(fromPeerId) === rtcConn) this.rtcConnections.delete(fromPeerId);
        rtcConn.close();
        return;
      }
      this.signalingService.sendAnswer(fromPeerId, answer);
    });

    // Handle incoming answers (we are the caller)
    this.signalingService.on('signal:answer', async (evt) => {
      const { fromPeerId, answer } = evt.payload;

      console.log(`[Hybrid] Received WebRTC answer from ${fromPeerId}`);

      const rtcConn = this.rtcConnections.get(fromPeerId);
      if (rtcConn && this.wsConnection.peers.has(fromPeerId)) {
        await rtcConn.handleAnswer(answer);
      } else {
        console.warn(`[Hybrid] Received answer from ${fromPeerId} but no connection exists`);
      }
    });

    // Handle incoming ICE candidates
    this.signalingService.on('signal:ice-candidate', async (evt) => {
      const { fromPeerId, candidate } = evt.payload;

      const rtcConn = this.rtcConnections.get(fromPeerId);
      if (rtcConn && this.wsConnection.peers.has(fromPeerId)) {
        await rtcConn.addIceCandidate(candidate);
      } else {
        console.warn(`[Hybrid] Received ICE candidate from ${fromPeerId} but no connection exists`);
      }
    });
  }

  /**
   * Setup handlers for a specific WebRTC connection
   */
  private setupWebRTCHandlers(rtcConn: WebRTCConnection, peerId: string): void {
    // Forward ICE candidates to remote peer
    rtcConn.on('rtc:ice-candidate', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      this.signalingService.sendIceCandidate(peerId, evt.payload.candidate);
    });

    // WebRTC connection established
    rtcConn.on('rtc:connected', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      const { usingTurn, retryCount } = evt.payload;
      const turnInfo = usingTurn ? ' (via TURN relay)' : '';
      const retryInfo = retryCount > 0 ? ` after ${retryCount} retries` : '';

      console.log(`[Hybrid] ✅ WebRTC connection established with ${peerId}${turnInfo}${retryInfo}`);
      this.emit('rtc:upgraded', {
        peerId,
        usingTurn,
        retryCount
      });
    });

    // WebRTC connection closed
    rtcConn.on('rtc:disconnected', () => {
      if (this.rtcConnections.get(peerId) !== rtcConn) return;
      console.log(`[Hybrid] WebRTC connection closed with ${peerId}, falling back to WebSocket`);
      this.rtcConnections.delete(peerId);
      this.initiatedRTC.delete(peerId);
      if (this.wsConnection.peers.has(peerId)) this.emit('rtc:downgraded', { peerId });
    });

    // WebRTC connection failed (before retry)
    rtcConn.on('rtc:connection-failed', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      const { retryCount, willRetry } = evt.payload;
      console.warn(`[Hybrid] WebRTC connection failed with ${peerId} (attempt ${retryCount})`);

      this.emit('rtc:connection-failed', evt.payload);

      if (!willRetry) {
        console.log(`[Hybrid] No more retries, using WebSocket fallback for ${peerId}`);
        this.rtcConnections.delete(peerId);
        this.initiatedRTC.delete(peerId);
        rtcConn.close();
        this.emit('rtc:downgraded', { peerId });
      }
    });

    // WebRTC retrying with TURN
    rtcConn.on('rtc:retrying', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      const { retryCount, usingTurn } = evt.payload;
      console.log(`[Hybrid] 🔄 Retrying WebRTC connection with ${peerId} (attempt ${retryCount}, TURN: ${usingTurn})`);
      this.emit('rtc:retrying', evt.payload);
    });

    // Forward data from WebRTC to application
    rtcConn.on('rtc:data', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      const decoded = evt?.payload?.payload;
      const syncFrame = decodeSyncEnvelope(decoded);
      if (syncFrame) {
        const syncPeer = this.wsConnection.getSyncPeerRef(peerId);
        if (syncPeer) {
          // The peer reference comes from the WebSocket lifecycle, while the
          // WebRTC connection supplies only the transport path.
          for (const listener of this._syncFrameListeners) listener(syncPeer, syncFrame);
        }
        return;
      }
      if (
        decoded &&
        typeof decoded === "object" &&
        !Array.isArray(decoded) &&
        ((decoded as Record<string, unknown>).version === 1 ||
          (decoded as Record<string, unknown>).kind === "sync")
      ) {
        return;
      }
      if (
        !decoded ||
        typeof decoded !== 'object' ||
        Array.isArray(decoded)
      ) {
        return;
      }

      // Keep WebRTC's application-facing message shape identical to the
      // WebSocket path. The peer ID captured for this connection is
      // authoritative; never trust an ID carried inside the data channel.
      const message = {
        ...(decoded as Record<string, unknown>),
        fromPeerId: peerId,
      };

      // Pass a complete event object so Emitter does not reinterpret the
      // canonical message payload as an event-shaped payload.
      this.emit('net:message', {
        type: 'net:message',
        payload: message,
        ts: Date.now(),
      });
    });

    // Forward errors
    rtcConn.on('rtc:error', (evt) => {
      if (this.rtcConnections.get(peerId) !== rtcConn || !this.wsConnection.peers.has(peerId)) return;
      console.error(`[Hybrid] WebRTC error with ${peerId}:`, evt.payload.error);
      this.emit('net:error', evt);
    });
  }

  private newPeerGeneration(peerId: string): number {
    const generation = ++this.nextPeerGeneration;
    this.peerGenerations.set(peerId, generation);
    return generation;
  }

  private invalidatePeerGeneration(peerId: string): void {
    this.peerGenerations.set(peerId, ++this.nextPeerGeneration);
  }

  private isPeerGenerationCurrent(peerId: string, peerGeneration: number, lifecycleGeneration: number): boolean {
    return this.lifecycleGeneration === lifecycleGeneration &&
      this.peerGenerations.get(peerId) === peerGeneration &&
      this.wsConnection.peers.has(peerId);
  }

  private cancelUpgrade(peerId: string): void {
    const timer = this.upgradeTimers.get(peerId);
    if (timer) clearTimeout(timer);
    this.upgradeTimers.delete(peerId);
  }

  private invalidateAllRTC(): void {
    this.lifecycleGeneration++;
    for (const timer of this.upgradeTimers.values()) clearTimeout(timer);
    this.upgradeTimers.clear();
    for (const [peerId, rtcConn] of this.rtcConnections) {
      this.rtcConnections.delete(peerId);
      rtcConn.close();
    }
    this.initiatedRTC.clear();
    this.peerGenerations.clear();
  }

  private readonly _syncFrameListeners = new Set<SyncFrameListener>();
}
