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
 * The deliberately opaque identity of an active transport peer.  A network
 * adapter creates a new reference for every peer-open and must retain it until
 * peer-close.  ConsensusCore compares references by identity; it never uses
 * an ID carried by a wire payload as sender authority.
 */
declare const syncPeerBrand: unique symbol;
export interface SyncPeerRef {
  readonly [syncPeerBrand]: "SyncPeerRef";
}

/** Network-owned constructor for a fresh, opaque peer reference. */
export function createSyncPeerRef(): SyncPeerRef {
  return Object.freeze({}) as SyncPeerRef;
}

export type SyncPeerListener = (peer: SyncPeerRef) => void;
export type SyncFrameListener = (peer: SyncPeerRef, frame: Uint8Array) => void;

/**
 * Typed CRDT sync port.  Wire encoding, envelope validation, and association
 * between a transport connection and SyncPeerRef belong to the implementation
 * of this port, not to core.
 */
export interface SyncTransport {
  onSyncPeerOpen(listener: SyncPeerListener): () => void;
  onSyncPeerClose(listener: SyncPeerListener): () => void;
  onSyncFrame(listener: SyncFrameListener): () => void;
  /** True means the frame was accepted by the transport for delivery. */
  sendSync(peer: SyncPeerRef, frame: Uint8Array): boolean;
}
