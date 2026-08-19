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

import { Emitter } from "../../core/events.js";
import { E2EEncryption, KeyExchangeMessage } from "../../network/E2EEncryption.js";

export interface CuttleE2ETransport {
  on(type: string, listener: (event: any) => unknown): unknown;
  off?(type: string, listener: (event: any) => unknown): unknown;
  sendToPeer(peerId: string, payload: KeyExchangeMessage): void;
}

interface PeerState {
  keySent: boolean;
  queuedKeyExchange?: KeyExchangeMessage;
}

interface Initialization {
  peerId: string;
  generation: number;
  promise: Promise<void>;
}

/** Owns Cuttle's transport-to-E2E handshake lifecycle. */
export class CuttleE2ESessionController extends Emitter {
  readonly e2e: E2EEncryption;
  private transport: CuttleE2ETransport | null = null;
  private localPeerId: string | null = null;
  private readonly peers = new Map<string, PeerState>();
  private initialization: Initialization | null = null;
  private lifecycleGeneration = 0;

  private readonly onMessage = (event: any): void => {
    const message = this.eventPayload(event);
    if (message?.type !== "key-exchange") return;

    const peerId = this.transportPeerId(event);
    if (!peerId) return;

    const state = this.peers.get(peerId) || { keySent: false };
    this.peers.set(peerId, state);

    if (!this.localPeerId) {
      if (!state.queuedKeyExchange) state.queuedKeyExchange = message as KeyExchangeMessage;
      return;
    }

    void this.acceptKeyExchange(peerId, message as KeyExchangeMessage, state);
  };

  private readonly onPeerConnected = (event: any): void => {
    const peerId = this.eventPayload(event)?.peerId || event?.peerId;
    if (typeof peerId !== "string" || peerId.length === 0) return;

    if (!this.peers.has(peerId)) this.peers.set(peerId, { keySent: false });
    if (this.localPeerId) this.sendLocalKeyOnce(peerId);
  };

  private readonly onPeerDisconnected = (event: any): void => {
    const peerId = this.eventPayload(event)?.peerId || event?.peerId;
    if (typeof peerId !== "string" || peerId.length === 0) return;

    this.peers.delete(peerId);
    this.e2e.removeSession(peerId);
  };

  private readonly onTransportDisconnected = (): void => {
    this.lifecycleGeneration++;
    this.localPeerId = null;
    this.peers.clear();
    this.e2e.clearSessions();
  };

  constructor(e2e: E2EEncryption, transport?: CuttleE2ETransport) {
    super();
    this.e2e = e2e;
    if (transport) this.attach(transport);
  }

  attach(transport: CuttleE2ETransport): this {
    if (this.transport === transport) return this;

    this.detach();
    this.transport = transport;
    transport.on("net:message", this.onMessage);
    transport.on("net:peer:connected", this.onPeerConnected);
    transport.on("net:peer:disconnected", this.onPeerDisconnected);
    transport.on("net:disconnected", this.onTransportDisconnected);
    return this;
  }

  detach(): this {
    if (!this.transport) return this;

    this.transport.off?.("net:message", this.onMessage);
    this.transport.off?.("net:peer:connected", this.onPeerConnected);
    this.transport.off?.("net:peer:disconnected", this.onPeerDisconnected);
    this.transport.off?.("net:disconnected", this.onTransportDisconnected);
    this.transport = null;
    this.onTransportDisconnected();
    return this;
  }

  initialize(localPeerId: string): Promise<void> {
    if (typeof localPeerId !== "string" || localPeerId.trim().length === 0) {
      return Promise.reject(new Error("A non-empty local peer ID is required"));
    }
    if (this.localPeerId && this.localPeerId !== localPeerId) {
      return Promise.reject(new Error("E2E session controller is already initialized"));
    }
    if (this.localPeerId) return Promise.resolve();

    const existing = this.initialization;
    if (existing) {
      if (existing.peerId === localPeerId) return existing.promise;
      // A replacement is valid only when the operation already in flight was
      // started in an earlier transport lifecycle.  The old sticky flag let a
      // second identity queue behind a fresh initialization started after the
      // disconnect.
      if (existing.generation === this.lifecycleGeneration) {
        return Promise.reject(new Error("E2E session controller is already initializing"));
      }

      // A disconnect can invalidate the previous operation while its Web
      // Crypto work is still in flight. Serialize the replacement so two
      // competing key pairs cannot be generated.
      const generation = this.lifecycleGeneration;
      const promise = existing.promise
        .catch(() => undefined)
        .then(() => this.completeInitialization(localPeerId, generation));
      const initialization = { peerId: localPeerId, generation, promise };
      this.initialization = initialization;
      this.observeInitialization(initialization);
      return promise;
    }

    const generation = this.lifecycleGeneration;
    const promise = this.completeInitialization(localPeerId, generation);
    const initialization = { peerId: localPeerId, generation, promise };
    this.initialization = initialization;
    this.observeInitialization(initialization);
    return promise;
  }

  private async completeInitialization(localPeerId: string, generation: number): Promise<void> {
    await this.e2e.initialize(localPeerId);
    if (generation !== this.lifecycleGeneration) {
      throw new Error("E2E initialization was cancelled by transport disconnect");
    }

    this.localPeerId = localPeerId;

    const peers = Array.from(this.peers.entries());
    for (const [peerId, state] of peers) {
      if (generation !== this.lifecycleGeneration) {
        throw new Error("E2E initialization was cancelled by transport disconnect");
      }
      this.sendLocalKeyOnce(peerId);
      const queued = state.queuedKeyExchange;
      delete state.queuedKeyExchange;
      if (queued) await this.acceptKeyExchange(peerId, queued, state);
    }
    if (generation !== this.lifecycleGeneration) {
      throw new Error("E2E initialization was cancelled by transport disconnect");
    }
  }

  private observeInitialization(initialization: Initialization): void {
    const cleanup = (): void => {
      if (this.initialization === initialization) this.initialization = null;
    };
    initialization.promise.then(cleanup, cleanup);
  }

  hasSession(peerId: string): boolean {
    return this.e2e.hasSession(peerId);
  }

  getPeerId(): string | null {
    return this.localPeerId;
  }

  private async acceptKeyExchange(
    peerId: string,
    message: KeyExchangeMessage,
    state: PeerState,
  ): Promise<void> {
    const generation = this.lifecycleGeneration;
    const accepted = await this.e2e.handleKeyExchange(message, peerId);
    if (!accepted) return;

    if (
      generation !== this.lifecycleGeneration
      || this.peers.get(peerId) !== state
      || !this.localPeerId
      || !this.transport
    ) {
      return;
    }

    this.sendLocalKeyOnce(peerId);
    this.emit("e2e:session-established", { peerId });
  }

  private sendLocalKeyOnce(peerId: string): void {
    if (!this.transport || !this.localPeerId) return;
    const state = this.peers.get(peerId) || { keySent: false };
    this.peers.set(peerId, state);
    if (state.keySent) return;

    const message = this.e2e.createKeyExchangeMessage();
    if (!message) return;
    state.keySent = true;
    this.transport.sendToPeer(peerId, message);
  }

  private eventPayload(event: any): any {
    return event?.payload !== undefined ? event.payload : event;
  }

  private transportPeerId(event: any): string | null {
    const peerId = event?.fromPeerId
      || event?.payload?.fromPeerId;
    return typeof peerId === "string" && peerId.length > 0 ? peerId : null;
  }
}

export default CuttleE2ESessionController;
