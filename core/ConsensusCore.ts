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

import type { IChronicle } from "./IChronicle.js";
import { Emitter } from "./events.js";
import type { SyncFrameListener, SyncPeerRef, SyncTransport } from "./SyncTransport.js";
import * as Automerge from "@automerge/automerge";

export interface SyncLimits {
  maxFrameBytes: number;
  maxPeerMessages: number;
  maxPeerBytes: number;
  maxGlobalMessages: number;
  maxGlobalBytes: number;
  windowMs: number;
}

export const DEFAULT_SYNC_LIMITS: SyncLimits = {
  maxFrameBytes: 1024 * 1024,
  maxPeerMessages: 100,
  maxPeerBytes: 4 * 1024 * 1024,
  maxGlobalMessages: 1000,
  maxGlobalBytes: 16 * 1024 * 1024,
  windowMs: 1000,
};

export type SyncViolationCode =
  | "peer-not-open"
  | "empty-frame"
  | "wrong-frame-type"
  | "frame-too-large"
  | "peer-rate-limit"
  | "global-rate-limit"
  | "invalid-automerge-frame";

export interface SyncViolation {
  readonly code: SyncViolationCode;
  readonly severity: "minor" | "major";
  readonly peer: SyncPeerRef;
}

interface RateSample {
  readonly at: number;
  readonly bytes: number;
}

interface PeerState {
  syncState: unknown;
  readonly samples: RateSample[];
  quarantined: boolean;
  busy: boolean;
  pending: boolean;
  retryTimer: unknown | null;
  retryDelayMs: number;
}

export interface RetryTimerScheduler {
  schedule(callback: () => void, delayMs: number): unknown;
  cancel(handle: unknown): void;
}

export interface ConsensusCoreOptions {
  limits?: Partial<SyncLimits>;
  /** Monotonic time in milliseconds, injectable for deterministic tests. */
  now?: () => number;
  /** Alias for integrations that call the monotonic source a clock. */
  clock?: () => number;
  /** Initial delay for a rejected send retry. */
  retryInitialDelayMs?: number;
  /** Maximum delay for a rejected send retry. */
  retryMaxDelayMs?: number;
  /** Injectable timer scheduler for deterministic retry tests. */
  retryScheduler?: RetryTimerScheduler;
}

function validPositiveInteger(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) > 0
    ? Math.floor(value as number)
    : fallback;
}

function validNonNegative(value: number | undefined, fallback: number): number {
  return Number.isFinite(value) && (value as number) >= 0 ? value as number : fallback;
}

function monotonicNow(): number {
  if (typeof performance !== "undefined" && typeof performance.now === "function") {
    return performance.now();
  }
  return Date.now();
}

const DEFAULT_RETRY_INITIAL_DELAY_MS = 25;
const DEFAULT_RETRY_MAX_DELAY_MS = 1000;

/**
 * Automerge sync state machine behind the typed SyncTransport boundary.
 * ConsensusCore intentionally has no wire/message decoder and no sender ID
 * input.  A peer is active only while its exact opaque reference is present.
 */
export class ConsensusCore extends Emitter {
  readonly session: IChronicle;
  readonly transport: SyncTransport;
  readonly debug = false;
  readonly limits: SyncLimits;

  private readonly _now: () => number;
  private readonly _peers = new Map<SyncPeerRef, PeerState>();
  private readonly _globalSamples: RateSample[] = [];
  private readonly _off: Array<() => void> = [];
  private readonly _retryInitialDelayMs: number;
  private readonly _retryMaxDelayMs: number;
  private readonly _retryScheduler: RetryTimerScheduler;
  private _receiving = false;
  private _closed = false;

  constructor(session: IChronicle, transport: SyncTransport, options: ConsensusCoreOptions = {}) {
    super();
    this.session = session;
    this.transport = transport;
    this._now = options.now ?? options.clock ?? monotonicNow;
    this._retryMaxDelayMs = validNonNegative(options.retryMaxDelayMs, DEFAULT_RETRY_MAX_DELAY_MS);
    this._retryInitialDelayMs = Math.min(
      validNonNegative(options.retryInitialDelayMs, DEFAULT_RETRY_INITIAL_DELAY_MS),
      this._retryMaxDelayMs,
    );
    this._retryScheduler = options.retryScheduler ?? {
      schedule: (callback, delayMs) => setTimeout(callback, delayMs),
      cancel: handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
    const supplied = options.limits ?? {};
    this.limits = {
      maxFrameBytes: validPositiveInteger(supplied.maxFrameBytes, DEFAULT_SYNC_LIMITS.maxFrameBytes),
      maxPeerMessages: validPositiveInteger(supplied.maxPeerMessages, DEFAULT_SYNC_LIMITS.maxPeerMessages),
      maxPeerBytes: validPositiveInteger(supplied.maxPeerBytes, DEFAULT_SYNC_LIMITS.maxPeerBytes),
      maxGlobalMessages: validPositiveInteger(supplied.maxGlobalMessages, DEFAULT_SYNC_LIMITS.maxGlobalMessages),
      maxGlobalBytes: validPositiveInteger(supplied.maxGlobalBytes, DEFAULT_SYNC_LIMITS.maxGlobalBytes),
      windowMs: validPositiveInteger(supplied.windowMs, DEFAULT_SYNC_LIMITS.windowMs),
    };

    const stateListener = () => {
      // Automerge emits state:changed from receiveSyncMessage before that
      // method returns its next sync state.  Mark work while inside the
      // receive transaction and drain only after the per-peer state is stored.
      if (this._receiving) {
        for (const state of this._peers.values()) state.pending = true;
      } else {
        this._scheduleAll();
      }
    };
    this.session.on("state:changed", stateListener);
    this._off.push(() => { this.session.off("state:changed", stateListener); });
    this._off.push(transport.onSyncPeerOpen(peer => this._openPeer(peer)));
    this._off.push(transport.onSyncPeerClose(peer => this._closePeer(peer)));
    const frameListener: SyncFrameListener = (peer, frame) => this._receive(peer, frame);
    this._off.push(transport.onSyncFrame(frameListener));
  }

  /** Stop listening to the transport and discard all per-peer sync state. */
  close(): void {
    this._closed = true;
    for (const state of this._peers.values()) this._cancelRetry(state);
    for (const off of this._off.splice(0)) off();
    this._peers.clear();
    this._globalSamples.length = 0;
  }

  get activePeerCount(): number {
    return this._peers.size;
  }

  private _openPeer(peer: SyncPeerRef): void {
    if (this._peers.has(peer)) return;
    this._peers.set(peer, {
      syncState: this.session.initSyncState(),
      samples: [],
      quarantined: false,
      busy: false,
      pending: false,
      retryTimer: null,
      retryDelayMs: this._retryInitialDelayMs,
    });
    this._schedule(peer);
  }

  private _closePeer(peer: SyncPeerRef): void {
    const state = this._peers.get(peer);
    if (!state) return;
    this._cancelRetry(state);
    this._peers.delete(peer);
  }

  private _scheduleAll(): void {
    for (const peer of this._peers.keys()) this._schedule(peer);
  }

  private _schedule(peer: SyncPeerRef): void {
    const state = this._peers.get(peer);
    if (!state || state.quarantined) return;
    state.pending = true;
    if (state.retryTimer !== null) return;
    this._drain(peer, state);
  }

  private _drain(peer: SyncPeerRef, state: PeerState): void {
    if (state.busy || !state.pending || state.quarantined) return;
    state.busy = true;
    state.pending = false;
    try {
      const generated = this.session.generateSyncMessage(state.syncState);
      if (generated.message === null) return;

      // A rejected send leaves the old Automerge sync state in place.  The
      // single pending bit coalesces retries instead of creating a queue.
      if (!this.transport.sendSync(peer, generated.message)) {
        state.pending = true;
        this._scheduleRetry(peer, state);
        this.emit("sync:backpressure", { peer });
        return;
      }
      state.syncState = generated.nextSyncState;
      state.retryDelayMs = this._retryInitialDelayMs;
    } finally {
      state.busy = false;
    }
  }

  private _scheduleRetry(peer: SyncPeerRef, state: PeerState): void {
    if (this._closed || this._peers.get(peer) !== state || state.retryTimer !== null) return;
    const delay = state.retryDelayMs;
    state.retryDelayMs = Math.min(this._retryMaxDelayMs, Math.max(delay * 2, this._retryInitialDelayMs));
    let timer: unknown;
    timer = this._retryScheduler.schedule(() => {
      // The map identity check is intentional: an old callback must not act
      // on a peer that was closed and reopened with the same opaque reference.
      if (state.retryTimer !== timer) return;
      state.retryTimer = null;
      if (this._closed || this._peers.get(peer) !== state) return;
      this._drain(peer, state);
    }, delay);
    state.retryTimer = timer;
  }

  private _cancelRetry(state: PeerState): void {
    if (state.retryTimer === null) return;
    this._retryScheduler.cancel(state.retryTimer);
    state.retryTimer = null;
  }

  private _receive(peer: SyncPeerRef, frame: Uint8Array): void {
    const state = this._peers.get(peer);
    if (!state) {
      this._violate(peer, "peer-not-open", "major");
      return;
    }
    if (state.quarantined) return;
    if (!(frame instanceof Uint8Array)) {
      this._violate(peer, "wrong-frame-type", "major");
      return;
    }
    if (frame.byteLength === 0) {
      this._violate(peer, "empty-frame", "minor");
      return;
    }
    if (frame.byteLength > this.limits.maxFrameBytes) {
      this._violate(peer, "frame-too-large", "major");
      return;
    }
    const now = this._now();
    this._purge(now, state.samples);
    this._purge(now, this._globalSamples);
    const peerBytes = state.samples.reduce((sum, sample) => sum + sample.bytes, 0);
    const globalBytes = this._globalSamples.reduce((sum, sample) => sum + sample.bytes, 0);
    if (
      state.samples.length >= this.limits.maxPeerMessages ||
      peerBytes + frame.byteLength > this.limits.maxPeerBytes
    ) {
      this._violate(peer, "peer-rate-limit", "major");
      return;
    }
    if (
      this._globalSamples.length >= this.limits.maxGlobalMessages ||
      globalBytes + frame.byteLength > this.limits.maxGlobalBytes
    ) {
      this._violate(peer, "global-rate-limit", "major");
      return;
    }
    state.samples.push({ at: now, bytes: frame.byteLength });
    this._globalSamples.push({ at: now, bytes: frame.byteLength });

    try {
      // Validate the Automerge sync encoding before crossing the Chronicle
      // interface.  This keeps malformed bytes from mutating or acknowledging
      // a session while leaving all wire-format concerns in the transport.
      Automerge.decodeSyncMessage(frame);
      this._receiving = true;
      const result = this.session.receiveSyncMessage(state.syncState, frame);
      state.syncState = result.nextSyncState;
      // receiveSyncMessage may not produce a state change for an ack.  Always
      // schedule once so the sender can receive the next protocol message.
      this._receiving = false;
      this._scheduleAll();
    } catch {
      this._receiving = false;
      this._violate(peer, "invalid-automerge-frame", "major");
    }
  }

  private _purge(now: number, samples: RateSample[]): void {
    const cutoff = now - this.limits.windowMs;
    while (samples.length > 0 && samples[0].at < cutoff) samples.shift();
  }

  private _violate(peer: SyncPeerRef, code: SyncViolationCode, severity: SyncViolation["severity"]): void {
    const diagnostic: SyncViolation = { code, severity, peer };
    this.emit("sync:violation", diagnostic);
    if (severity === "major") {
      const state = this._peers.get(peer);
      if (state) state.quarantined = true;
      this.emit("sync:quarantined", { peer });
    }
  }
}

export type { SyncFrameListener, SyncPeerRef, SyncTransport } from "./SyncTransport.js";
